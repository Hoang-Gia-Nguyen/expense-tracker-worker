// @vitest-environment node
import { Miniflare } from 'miniflare';
import * as esbuild from 'esbuild';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';

const PROJECT_ROOT = path.resolve(process.cwd());
const BUNDLE_PATH = path.join(PROJECT_ROOT, '.test-bundle', 'worker.mjs');

// Split SQL into individual statements, filtering out empty lines and PRAGMAs
function splitSqlStatements(sql) {
  return sql
    .split(';')
    .map(s => s.trim())
    .filter(s => s.length > 0 && !s.toUpperCase().startsWith('PRAGMA'));
}

describe('API Integration Tests (real D1)', () => {
  let mf;
  let db;
  let providerItems = [];

  async function scanReceipt() {
    const form = new FormData();
    form.append('image', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'receipt.jpg', { type: 'image/jpeg' }));
    form.append('categories', JSON.stringify(['Food', 'Other']));
    const request = new Request('http://localhost/api/expenses/extract?save=true', {
      method: 'POST',
      body: form,
    });
    return mf.dispatchFetch(request.url, {
      method: 'POST',
      headers: Object.fromEntries(request.headers),
      body: new Uint8Array(await request.arrayBuffer()),
    });
  }

  beforeAll(async () => {
    // Bundle the worker with all dependencies inlined
    await esbuild.build({
      entryPoints: [path.join(PROJECT_ROOT, 'index.js')],
      bundle: true,
      outfile: BUNDLE_PATH,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      sourcemap: false,
      minify: false,
    });

    mf = new Miniflare({
      modules: true,
      modulesRoot: PROJECT_ROOT,
      scriptPath: BUNDLE_PATH,
      compatibilityFlags: ['nodejs_compat'],
      compatibilityDate: '2025-07-27',
      bindings: {
        APP_ENV: 'development',
        ALLOW_UNAUTHENTICATED_LOCAL: 'true',
        AI_API_KEY: 'test-secret',
        AI_API_URL: 'https://ai.example/v1',
      },
      outboundService: async () => Response.json({
        choices: [{ message: { content: JSON.stringify({ merchant: 'Test merchant', items: providerItems }) } }],
      }),
      assets: {
        directory: path.join(PROJECT_ROOT, 'public'),
        binding: 'ASSETS',
        routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
      },
      d1Databases: { D1_DATABASE: 'test-db' },
    });

    // Apply schema using prepare().run() since exec has issues with multi-line DDL
    db = await mf.getD1Database('D1_DATABASE');
    const schema = fs.readFileSync(path.join(PROJECT_ROOT, 'schema.sql'), 'utf8');
    for (const stmt of splitSqlStatements(schema)) {
      await db.prepare(stmt).run();
    }
    // Insert test data with proper datetime format (Zod schema expects ISO 8601 datetime)
    await db.prepare("INSERT INTO expense (Date, Amount, Description, Category) VALUES ('2025-06-15T00:00:00Z', 220000, 'CGV Cinema', 'Entertainment')").run();
    await db.prepare("INSERT INTO expense (Date, Amount, Description, Category) VALUES ('2025-06-20T00:00:00Z', 100000, 'Groceries', 'Food')").run();
    await db.prepare("INSERT INTO expense (Date, Amount, Description, Category) VALUES ('2025-07-05T00:00:00Z', 500000, 'Rent', 'Home')").run();
    await db.prepare("INSERT INTO expense (Date, Amount, Description, Category) VALUES ('2025-07-10T00:00:00Z', 150000, 'Gas', 'Transportation')").run();
    await db.prepare("INSERT INTO expense (Date, Amount, Description, Category) VALUES ('2025-08-01T00:00:00Z', 2000000, 'School Fee', 'Baby')").run();
  });

  afterAll(async () => {
    await mf.dispose();
  });

  it.each(['expense', 'summary', 'insights', 'big-expenses', 'investments'])(
    'serves the %s page after canonicalizing its URL',
    async (page) => {
      const url = new URL(`http://localhost/${page}?month=06`);
      const redirect = await mf.dispatchFetch(url, { redirect: 'manual' });
      expect(redirect.status).toBe(307);
      const target = new URL(redirect.headers.get('Location'), url);
      expect(target.href).toBe(`http://localhost/${page}/?month=06`);

      const response = await mf.dispatchFetch(target, { redirect: 'manual' });
      expect(response.status).toBe(200);
      expect(response.headers.get('Content-Type')).toContain('text/html');
      expect(await response.text()).toBe(fs.readFileSync(path.join(PROJECT_ROOT, 'public', page, 'index.html'), 'utf8'));
    },
  );

  it('GET /api/expense returns expenses for a valid month with correct casing', async () => {
    const res = await mf.dispatchFetch('http://localhost/api/expense?year=2025&month=06');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/json');

    const data = await res.json();
    expect(Array.isArray(data)).toBe(true);
    expect(data.length).toBe(2);

    // Verify lowercase keys from SQL aliasing
    const expense = data[0];
    expect(expense).toHaveProperty('rowid');
    expect(expense).toHaveProperty('date');
    expect(expense).toHaveProperty('amount');
    expect(expense).toHaveProperty('description');
    expect(expense).toHaveProperty('category');
    expect(expense).toHaveProperty('receiptImageId');
    // Verify NOT uppercase (regression check)
    expect(expense.Date).toBeUndefined();
    expect(expense.Amount).toBeUndefined();
  });

  it('GET /api/expense returns empty array for month with no data', async () => {
    const res = await mf.dispatchFetch('http://localhost/api/expense?year=2020&month=01');
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toEqual([]);
  });

  it('stores and serves a receipt image linked to an expense', async () => {
    const insertExpense = await db.prepare(
      "INSERT INTO expense (Date, Amount, Description, Category) VALUES ('2026-06-08T00:00:00Z', 88000, 'Scanned coffee', 'Food')"
    ).run();
    const expenseId = insertExpense.meta.last_row_id;
    const receiptImageId = 'integration-receipt';
    const imageBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

    await db.prepare(
      'INSERT INTO receipt_image (Id, MimeType, FileName, ImageData) VALUES (?, ?, ?, ?)'
    ).bind(receiptImageId, 'image/jpeg', 'coffee.jpg', imageBytes).run();
    await db.prepare(
      'INSERT INTO expense_receipt (ExpenseId, ReceiptImageId) VALUES (?, ?)'
    ).bind(expenseId, receiptImageId).run();

    const response = await mf.dispatchFetch(
      `http://localhost/api/expenses/receipt-image?expenseId=${expenseId}`
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('image/jpeg');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(imageBytes);

    const listResponse = await mf.dispatchFetch('http://localhost/api/expense?year=2026&month=06');
    const expenses = await listResponse.json();
    const savedExpense = expenses.find(expense => expense.rowid === expenseId);
    expect(savedExpense.receiptImageId).toBe(receiptImageId);
  });

  it('saves multiple extracted expenses with a shared image and removes it after the final expense is deleted', async () => {
    providerItems = [
      { date: '2026-12-13', amount: 50000, description: 'First receipt', category: 'Food' },
      { date: '2026-12-13', amount: 60000, description: 'Second receipt', category: 'Other' },
    ];
    const response = await scanReceipt();
    expect(response.status).toBe(200);
    const receipt = await response.json();
    expect(receipt.saved).toBe(true);
    expect(receipt.items).toHaveLength(2);
    const [first, second] = receipt.items;
    expect(Number.isSafeInteger(first.rowid)).toBe(true);
    expect(second.rowid).not.toBe(first.rowid);
    expect(second.receiptImageId).toBe(first.receiptImageId);

    const removeExpense = id => mf.dispatchFetch('http://localhost/api/expense', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    expect((await removeExpense(first.rowid)).status).toBe(200);
    const imageResponse = await mf.dispatchFetch(`http://localhost/api/expenses/receipt-image?expenseId=${second.rowid}`);
    expect(imageResponse.status).toBe(200);
    expect(new Uint8Array(await imageResponse.arrayBuffer())).toEqual(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    expect((await removeExpense(second.rowid)).status).toBe(200);
    expect(await db.prepare('SELECT Id FROM receipt_image WHERE Id = ?').bind(first.receiptImageId).first()).toBeNull();
    expect(await db.prepare('SELECT ExpenseId FROM expense_receipt WHERE ReceiptImageId = ?').bind(first.receiptImageId).first()).toBeNull();
    expect((await mf.dispatchFetch(`http://localhost/api/expenses/receipt-image?expenseId=${second.rowid}`)).status).toBe(404);
  });

  it('rolls back the image and every expense when a receipt link cannot be saved', async () => {
    const counts = async () => Promise.all(['expense', 'receipt_image', 'expense_receipt'].map(table =>
      db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first('count')
    ));
    const before = await counts();
    await db.prepare(`CREATE TRIGGER reject_receipt_link BEFORE INSERT ON expense_receipt
      WHEN (SELECT Description FROM expense WHERE rowid = NEW.ExpenseId) = 'Reject receipt'
      BEGIN SELECT RAISE(ABORT, 'forced receipt link failure'); END`).run();
    try {
      providerItems = [
        { date: '2026-12-13', amount: 50000, description: 'Valid receipt', category: 'Food' },
        { date: '2026-12-13', amount: 60000, description: 'Reject receipt', category: 'Food' },
      ];
      expect((await scanReceipt()).status).toBe(500);
      expect(await counts()).toEqual(before);
    } finally {
      await db.prepare('DROP TRIGGER reject_receipt_link').run();
    }
  });

  it('GET /api/expense returns 400 for missing params', async () => {
    const res = await mf.dispatchFetch('http://localhost/api/expense?year=2025');
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).toContain('Missing or invalid query parameters');
  });

  it('GET /api/summary returns category spend for a month', async () => {
    const res = await mf.dispatchFetch('http://localhost/api/summary?year=2025&month=06');
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data)).toBe(true);
    expect(data.length).toBeGreaterThan(0);
    expect(data[0]).toHaveProperty('category');
    expect(data[0]).toHaveProperty('spend_vnd');
  });

  it('GET /api/summary returns 400 for missing params', async () => {
    const res = await mf.dispatchFetch('http://localhost/api/summary?month=06');
    expect(res.status).toBe(400);
  });

  it('GET /api/insights returns insights data with correct structure', async () => {
    const res = await mf.dispatchFetch('http://localhost/api/insights');
    expect(res.status).toBe(200);
    const data = await res.json();

    expect(data).toHaveProperty('dailySeries');
    expect(data).toHaveProperty('dailySpikes');
    expect(data).toHaveProperty('categorySpikes');
    expect(data).toHaveProperty('topTransactions');

    expect(Array.isArray(data.dailySeries)).toBe(true);
    expect(data.dailySeries.length).toBe(30);
    expect(data.dailySeries[0]).toHaveProperty('date');
    expect(data.dailySeries[0]).toHaveProperty('total');

    // Category spikes should exist since data spans multiple months
    expect(Array.isArray(data.categorySpikes)).toBe(true);

    // Verify lowercase keys on topTransactions
    if (data.topTransactions.length > 0) {
      const tx = data.topTransactions[0];
      expect(tx).toHaveProperty('date');
      expect(tx).toHaveProperty('amount');
      expect(tx).toHaveProperty('description');
      expect(tx).toHaveProperty('category');
      expect(tx.Date).toBeUndefined();
      expect(tx.Amount).toBeUndefined();
    }
  });

  it('GET /api/config returns frontend configuration', async () => {
    const res = await mf.dispatchFetch('http://localhost/api/config');
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toHaveProperty('apiUrl');
    expect(data).toHaveProperty('monthlyBudget');
    expect(data).toHaveProperty('totalBudget');
    expect(data).toHaveProperty('categoryConfig');
    expect(data).toHaveProperty('categoryOrder');
  });

  let createdExpenseId;

  it('POST /api/expense creates a new expense', async () => {
    const res = await mf.dispatchFetch('http://localhost/api/expense', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: '2026-06-07T00:00:00Z',
        amount: 250000,
        description: 'Integration test lunch',
        category: 'Food',
      }),
    });
    expect(res.status).toBe(201);
    expect(await res.text()).toBe('Expense added successfully');

    // Verify it was inserted
    const getRes = await mf.dispatchFetch('http://localhost/api/expense?year=2026&month=06');
    const expenses = await getRes.json();
    const inserted = expenses.find(e => e.description === 'Integration test lunch');
    expect(inserted).toBeDefined();
    expect(inserted.amount).toBe(250000);
    expect(inserted.category).toBe('Food');
    expect(inserted.date).toBe('2026-06-07T00:00:00Z');
    createdExpenseId = inserted.rowid;
  });

  it('POST /api/expense returns 400 for missing fields', async () => {
    const res = await mf.dispatchFetch('http://localhost/api/expense', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: '2026-06-07T00:00:00Z', amount: 100 }),
    });
    expect(res.status).toBe(400);
  });

  it('PUT /api/expense updates the created expense', async () => {
    expect(createdExpenseId).toBeDefined();

    const res = await mf.dispatchFetch('http://localhost/api/expense', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: createdExpenseId,
        date: '2026-06-07T00:00:00Z',
        amount: 999999,
        description: 'Updated lunch',
        category: 'Entertainment',
      }),
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('Expense updated successfully');

    // Verify update
    const getRes = await mf.dispatchFetch('http://localhost/api/expense?year=2026&month=06');
    const expenses = await getRes.json();
    const updated = expenses.find(e => e.rowid === createdExpenseId);
    expect(updated).toBeDefined();
    expect(updated.amount).toBe(999999);
    expect(updated.description).toBe('Updated lunch');
    expect(updated.category).toBe('Entertainment');
  });

  it('PUT /api/expense returns 400 for missing id', async () => {
    const res = await mf.dispatchFetch('http://localhost/api/expense', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: '2026-06-07T00:00:00Z', amount: 100, description: 'test', category: 'Food' }),
    });
    expect(res.status).toBe(400);
  });

  it('DELETE /api/expense deletes the created expense', async () => {
    expect(createdExpenseId).toBeDefined();

    const res = await mf.dispatchFetch('http://localhost/api/expense', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: createdExpenseId }),
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('Expense deleted successfully');

    // Verify deletion
    const getRes = await mf.dispatchFetch('http://localhost/api/expense?year=2026&month=06');
    const expenses = await getRes.json();
    const deleted = expenses.find(e => e.rowid === createdExpenseId);
    expect(deleted).toBeUndefined();
  });

  it('DELETE /api/expense returns 404 for non-existent id', async () => {
    const res = await mf.dispatchFetch('http://localhost/api/expense', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 999999 }),
    });
    expect(res.status).toBe(404);
  });

  it('CORS headers are present on API responses for allowed origins', async () => {
    const res = await mf.dispatchFetch('http://localhost/api/expense?year=2025&month=06', {
      headers: { Origin: 'http://localhost:8787' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:8787');
  });

  it('CORS returns null origin for disallowed origins', async () => {
    const res = await mf.dispatchFetch('http://localhost/api/expense?year=2025&month=06', {
      headers: { Origin: 'https://evil.com' },
    });
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('null');
  });

  it('OPTIONS preflight returns 204 with CORS headers', async () => {
    const res = await mf.dispatchFetch('http://localhost/api/expense', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:8787',
        'Access-Control-Request-Method': 'GET',
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:8787');
    expect(res.headers.get('Access-Control-Allow-Methods')).toBe('GET, POST, PUT, PATCH, DELETE, OPTIONS');
  });

  it('unknown API routes return 404', async () => {
    const res = await mf.dispatchFetch('http://localhost/api/nonexistent');
    expect(res.status).toBe(404);
  });

  it('D1 schema views exist and are queryable', async () => {
    const stmt = db.prepare('SELECT COUNT(*) as cnt FROM v_monthly_category_spend WHERE year_month = ?');
    const { results } = await stmt.bind('2025-06').all();
    expect(Number(results[0].cnt)).toBeGreaterThan(0);
  });
});
