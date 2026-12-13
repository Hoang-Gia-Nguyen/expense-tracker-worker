/** @vitest-environment node */
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from './index';

const requestId = '341ca4ab-b320-4bd8-8af7-a9a996688eb2';
const item = { date: '2026-12-13', amount: 10000, description: 'PRIVATE MERCHANT', category: 'Food' };
function env(overrides = {}) {
  return { APP_ENV: 'development', ALLOW_UNAUTHENTICATED_LOCAL: 'true', AI_API_KEY: 'secret',
    RECEIPT_ANALYTICS: { writeDataPoint: vi.fn() }, ...overrides };
}
function scan(save = false) {
  const form = new FormData();
  form.append('image', new File(['PRIVATE IMAGE'], 'PRIVATE FILENAME.jpg', { type: 'image/jpeg' }));
  form.append('categories', '["Food"]');
  return new Request(`http://localhost/api/expenses/extract?save=${save}`, {
    method: 'POST', headers: { 'X-Receipt-Request-Id': requestId }, body: form,
  });
}
function provider(content = JSON.stringify({ items: [item] })) {
  return Response.json({ choices: [{ message: { content } }] });
}
function browserRequest(body) {
  return new Request('http://localhost/api/expenses/scan-events', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}
const browserEvent = { requestId, stage: 'preparation', durationMs: 10, imageBytes: 100, imageType: 'image/jpeg' };
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Receipt scan observability', () => {
  it('records one terminal success with a correlatable ID and no receipt contents', async () => {
    const settings = env();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(provider()));
    const response = await worker.fetch(scan(), settings);
    expect(response.status).toBe(200);
    expect(response.headers.get('X-Receipt-Request-Id')).toBe(requestId);
    expect(settings.RECEIPT_ANALYTICS.writeDataPoint).toHaveBeenCalledOnce();
    const point = settings.RECEIPT_ANALYTICS.writeDataPoint.mock.calls[0][0];
    expect(point.blobs.slice(0,6)).toEqual(['receipt_scan','development','server','success','completed','']);
    expect(point.blobs[7]).toBe(requestId);
    expect(point.doubles[6]).toBe(1);
    expect(JSON.stringify(point)).not.toContain('PRIVATE');
    expect(JSON.stringify(point)).not.toContain('secret');
  });
  it('distinguishes empty results from success', async () => {
    const settings = env();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(provider('{"items":[]}')));
    expect((await worker.fetch(scan(), settings)).status).toBe(200);
    expect(settings.RECEIPT_ANALYTICS.writeDataPoint.mock.calls[0][0].blobs[3]).toBe('empty');
  });
  it.each([
    ['provider_http_error', () => new Response('PRIVATE PROVIDER BODY', { status: 429 }), 'provider_request', 429],
    ['provider_invalid_json', () => new Response('not JSON'), 'provider_json', 200],
    ['provider_invalid_content', () => provider('not JSON'), 'provider_content', 200],
    ['provider_invalid_schema', () => provider('{"items":[{"amount":-1}]}'), 'provider_schema', 200],
  ])('identifies %s without exposing provider data', async (code, reply, stage, status) => {
    const settings = env();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply()));
    const response = await worker.fetch(scan(), settings);
    expect(response.status).toBe(502);
    const point = settings.RECEIPT_ANALYTICS.writeDataPoint.mock.calls[0][0];
    expect(point.blobs.slice(3,6)).toEqual(['failed', stage, code]);
    expect(point.doubles.slice(0,2)).toEqual([502,status]);
    expect(await response.text()).not.toContain('PRIVATE');
    expect(settings.RECEIPT_ANALYTICS.writeDataPoint).toHaveBeenCalledOnce();
  });
  it.each([['TimeoutError','provider_timeout'], ['TypeError','provider_network_error']])(
    'separates %s from other provider failures', async (name, code) => {
      const settings = env();
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Object.assign(new Error('network'), { name })));
      expect((await worker.fetch(scan(), settings)).status).toBe(502);
      expect(settings.RECEIPT_ANALYTICS.writeDataPoint.mock.calls[0][0].blobs[5]).toBe(code);
    },
  );
  it('records timeout while reading the provider body', async () => {
    const settings = env();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200,
      json: async () => { throw new DOMException('timeout', 'TimeoutError'); } }));
    expect((await worker.fetch(scan(), settings)).status).toBe(502);
    expect(settings.RECEIPT_ANALYTICS.writeDataPoint.mock.calls[0][0].blobs[5]).toBe('provider_timeout');
  });
  it('separates storage failure after successful AI extraction', async () => {
    const settings = env({ D1_DATABASE: { prepare: () => ({ bind: () => ({}) }),
      batch: vi.fn().mockRejectedValue(new Error('D1 unavailable')) } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(provider()));
    expect((await worker.fetch(scan(true), settings)).status).toBe(500);
    const point = settings.RECEIPT_ANALYTICS.writeDataPoint.mock.calls[0][0];
    expect(point.blobs.slice(4,6)).toEqual(['storage','storage_error']);
    expect(point.doubles.slice(6)).toEqual([1,1,0]);
  });
  it.each([undefined, { writeDataPoint: () => { throw new Error('analytics down'); } }])(
    'keeps successful scans working when analytics is unavailable', async (binding) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(provider()));
      expect((await worker.fetch(scan(), env({ RECEIPT_ANALYTICS: binding }))).status).toBe(200);
    },
  );
  it('records validation and configuration errors before calling the provider', async () => {
    const settings = env({ AI_API_KEY: undefined });
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    expect((await worker.fetch(scan(), settings)).status).toBe(503);
    expect(settings.RECEIPT_ANALYTICS.writeDataPoint.mock.calls[0][0].blobs[5]).toBe('configuration_missing');
    settings.AI_API_KEY = 'secret';
    const response = await worker.fetch(new Request('http://localhost/api/expenses/extract', { method: 'POST' }), settings);
    expect(response.status).toBe(400);
    expect(settings.RECEIPT_ANALYTICS.writeDataPoint.mock.calls[1][0].blobs[5]).toBe('validation_error');
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('accepts bounded browser failure metadata as a separate source', async () => {
    const settings = env();
    expect((await worker.fetch(browserRequest(browserEvent), settings)).status).toBe(204);
    expect(settings.RECEIPT_ANALYTICS.writeDataPoint.mock.calls[0][0].blobs.slice(2,6))
      .toEqual(['browser','failed','preparation','browser_preparation_error']);
  });
  it.each([
    { ...browserEvent, filename: 'PRIVATE' }, { ...browserEvent, imageBytes: -1 },
    { ...browserEvent, stage: 'arbitrary' }, { ...browserEvent, requestId: 'invalid' },
  ])('rejects invalid or private browser fields', async (body) => {
    const settings = env();
    expect((await worker.fetch(browserRequest(body), settings)).status).toBe(400);
    expect(settings.RECEIPT_ANALYTICS.writeDataPoint).not.toHaveBeenCalled();
  });
  it('bounds browser event bodies without a Content-Length', async () => {
    const settings = env();
    expect((await worker.fetch(browserRequest({ data: 'x'.repeat(3000) }), settings)).status).toBe(413);
    expect(settings.RECEIPT_ANALYTICS.writeDataPoint).not.toHaveBeenCalled();
  });
  it('requires Access authentication for browser events', async () => {
    const settings = env({ APP_ENV: 'production' });
    const response = await worker.fetch(browserRequest(browserEvent), settings);
    expect([401,503]).toContain(response.status);
    expect(settings.RECEIPT_ANALYTICS.writeDataPoint).not.toHaveBeenCalled();
  });
});
