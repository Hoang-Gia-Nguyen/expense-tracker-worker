/**
 * @vitest-environment node
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from './index';

function createEnv(overrides = {}) {
  return {
    APP_ENV: 'development',
    ALLOW_UNAUTHENTICATED_LOCAL: 'true',
    AI_API_KEY: 'test-secret',
    AI_API_URL: 'https://ai.example/v1',
    AI_MODEL: 'test-model',
    ASSETS: { fetch: vi.fn() },
    ...overrides,
  };
}

function createReceiptRequest(categories = ['Food', 'Other']) {
  const form = new FormData();
  form.append('image', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'receipt.jpg', {
    type: 'image/jpeg',
  }));
  form.append('categories', JSON.stringify(categories));
  return new Request('http://localhost/api/expenses/extract', {
    method: 'POST',
    body: form,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('POST /api/expenses/extract', () => {
  it('sends the receipt to the configured vision model and returns validated expenses', async () => {
    const providerFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{
        message: {
          content: '```json\n' + JSON.stringify({
            merchant: 'Corner Market',
            items: [{
              date: '2026-12-10',
              amount: '125,000',
              description: 'Corner Market',
              category: 'Food',
            }],
          }) + '\n```',
        },
      }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', providerFetch);

    const response = await worker.fetch(createReceiptRequest(), createEnv());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      merchant: 'Corner Market',
      items: [{
        date: '2026-12-10',
        amount: 125000,
        description: 'Corner Market',
        category: 'Food',
      }],
    });

    expect(providerFetch).toHaveBeenCalledOnce();
    const [url, options] = providerFetch.mock.calls[0];
    expect(url).toBe('https://ai.example/v1/chat/completions');
    expect(options.headers.Authorization).toBe('Bearer test-secret');
    const providerBody = JSON.parse(options.body);
    expect(providerBody.model).toBe('test-model');
    expect(providerBody.messages[1].content[1].image_url.url).toMatch(/^data:image\/jpeg;base64,/);
  });

  it('returns 503 when the Cloudflare secret is missing', async () => {
    const providerFetch = vi.fn();
    vi.stubGlobal('fetch', providerFetch);

    const response = await worker.fetch(
      createReceiptRequest(),
      createEnv({ AI_API_KEY: undefined }),
    );

    expect(response.status).toBe(503);
    await expect(response.text()).resolves.toBe('Receipt extraction is not configured');
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it('does not expose provider authentication errors to the browser', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('denied', { status: 401 })));

    const response = await worker.fetch(createReceiptRequest(), createEnv());

    expect(response.status).toBe(502);
    await expect(response.text()).resolves.toBe('Receipt AI provider rejected the request');
  });
});
