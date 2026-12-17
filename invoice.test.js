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

function createReceiptRequest(categories = ['Food', 'Other'], save = false) {
  const form = new FormData();
  form.append('image', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'receipt.jpg', {
    type: 'image/jpeg',
  }));
  form.append('categories', JSON.stringify(categories));
  return new Request(`http://localhost/api/expenses/extract${save ? '?save=true' : ''}`, {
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

  it('uses the 9Gateway endpoint when no provider URL is configured', async () => {
    const providerFetch = vi.fn().mockResolvedValue(new Response('denied', { status: 401 }));
    vi.stubGlobal('fetch', providerFetch);

    const response = await worker.fetch(
      createReceiptRequest(),
      createEnv({ AI_API_URL: undefined }),
    );

    expect(response.status).toBe(502);
    expect(providerFetch).toHaveBeenCalledOnce();
    expect(providerFetch.mock.calls[0][0]).toBe('https://api.9gateway.stream/v1/chat/completions');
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

  it('stores the receipt image and creates expenses when save is requested', async () => {
    const providerFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            merchant: 'Corner Market',
            items: [{
              date: '2026-12-10',
              amount: 125000,
              description: 'Corner Market',
              category: 'Food',
            }],
          }),
        },
      }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', providerFetch);

    const preparedStatements = [];
    const db = {
      prepare: vi.fn((sql) => ({
        bind: vi.fn((...args) => {
          const statement = {
            sql,
            args,
            run: vi.fn().mockResolvedValue({ success: true, meta: { changes: 1 } }),
            first: vi.fn().mockResolvedValue(null),
          };
          preparedStatements.push(statement);
          return statement;
        }),
      })),
      batch: vi.fn()
        .mockResolvedValueOnce([
          { success: true, meta: { changes: 1 } },
          { success: true, meta: { last_row_id: 41 } },
          { success: true, meta: { changes: 1 } },
        ]),
    };

    const response = await worker.fetch(
      createReceiptRequest(['Food', 'Other'], true),
      createEnv({ D1_DATABASE: db }),
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.saved).toBe(true);
    expect(body.items[0]).toMatchObject({
      rowid: 41,
      description: 'Corner Market',
    });
    expect(body.items[0].receiptImageId).toMatch(/^[0-9a-f-]{36}$/);

    const imageInsert = preparedStatements.find(statement =>
      statement.sql.startsWith('INSERT INTO receipt_image')
    );
    expect(imageInsert.args[1]).toBe('image/jpeg');
    expect(imageInsert.args[3]).toBeInstanceOf(ArrayBuffer);
    expect(db.batch).toHaveBeenCalledOnce();
  });
});
