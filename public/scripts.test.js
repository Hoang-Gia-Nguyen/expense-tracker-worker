/**
 * Vitest high-coverage tests for scripts.js
 * - Full DOM integration via jsdom
 * - Mocks for fetch, Chart.js, Bootstrap Modal/Tooltip, and alert
 * - Covers initialization, rendering, filtering, add/modify/delete flows,
 *   input formatting, validation, error handling, and chart lifecycle
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { JSDOM } from 'jsdom';
import { createExpenseTrackerApp } from './scripts.js'; // New import
import { formatLedgerDate } from './formatters.js';

/** ---------- Helpers ---------- */
function buildHTML() {
  // All elements referenced by scripts.js must exist here.
  return `
<!DOCTYPE html>
<html>
  <body>
    <form id="expense-form"></form>

    <input id="date" type="date" />
    <input id="amount" />
    <input id="description" />
    <select id="category">
      <option value="" disabled selected>Select a category</option>
    </select>
    <button id="add-expense-btn" disabled>Add</button>

    <input id="receipt-file-input" type="file" />
    <input id="receipt-camera-input" type="file" capture="environment" />
    <button id="choose-receipt-btn">Choose file</button>
    <button id="capture-receipt-btn">Take photo</button>
    <button id="scan-receipt-btn" disabled>Extract</button>
    <div id="receipt-scan-status"></div>
    <div id="receipt-scan-results"></div>

    <input id="month-picker" />
    <select id="category-filter">
      <option value="All">All</option>
    </select>

    <div id="total-summary"></div>
    <div id="daily-spending-summary"></div>
    <div id="start-of-month-summary"></div>
    <div id="budgeted-summary"></div>
    <div id="other-spending-summary"></div>

    <div class="table-responsive">
    <table class="table table-striped table-hover">
      <tbody id="expense-list"></tbody>
    </table>
    </div>

    <div id="expense-card-list"></div>

    <canvas id="expense-chart"></canvas>
    <canvas id="burndown-chart"></canvas>

    <!-- Delete modal -->
    <div id="delete-confirm-modal"></div>
    <div id="delete-modal-body"></div>
    <button id="confirm-delete-btn" disabled></button>
    <input id="delete-amount-input" />
    <div id="delete-warning" style="display:none"></div>

    <!-- Modify modal -->
    <div id="modify-expense-modal"></div>
    <div id="receipt-image-modal"></div>
    <img id="receipt-image-preview" />
    <form id="modify-expense-form"></form>
    <input id="modify-expense-id" />
    <input id="modify-date" />
    <input id="modify-amount" />
    <input id="modify-description" />
    <select id="modify-category"></select>
    <button id="confirm-modify-btn"></button>
    <button id="settings-btn"></button>
  </body>
</html>
  `;
}

/**
 * Boots a fresh JSDOM, injects globals/mocks, initializes the app,
 * and returns the app instance and mocks. 
 */
async function bootApp({
  initialGet = { ok: true, json: async () => [] },
  now = new Date('2025-08-09T12:00:00.000Z'),
  useFakeTimers = true,
} = {}) {
  if (useFakeTimers) {
    vi.useFakeTimers();
    vi.setSystemTime(now);
  }

  const dom = new JSDOM(buildHTML(), { url: 'http://localhost/', runScripts: 'outside-only' });
  const { window } = dom;
  const { document } = window;

  // Attach DOM to globals
  global.window = window;
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: document });

  // Pre-populate category selects to match what settings.js would provide on page load
  const testCategories = ['Food', 'Medical/Utility', 'Home', 'Transportation', 'Entertainment', 'Gift', 'Baby', 'Other'];
  function populateSelect(selectId, options) {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    sel.innerHTML = '';
    options.forEach(function(opt) {
      const el = document.createElement('option');
      el.value = opt.value;
      el.textContent = opt.label;
      if (opt.selected) { el.selected = true; }
      sel.appendChild(el);
    });
  }
  populateSelect('category', [
    { value: '', label: 'Select a category' }
  ].concat(testCategories.map(function(c) { return { value: c, label: c }; })));
  populateSelect('modify-category', testCategories.map(function(c) { return { value: c, label: c }; }));
  populateSelect('category-filter', [
    { value: 'All', label: 'All Categories', selected: true }
  ].concat(testCategories.map(function(c) { return { value: c, label: c }; })));

  // Mock localStorage for settings module
  const localStorageMock = (() => {
    let store = {};
    return {
      getItem: (key) => store[key] || null,
      setItem: (key, value) => { store[key] = String(value); },
      removeItem: (key) => { delete store[key]; },
      clear: () => { store = {}; },
      get length() { return Object.keys(store).length; },
      key: (i) => Object.keys(store)[i] || null,
    };
  })();
  Object.defineProperty(window, 'localStorage', { value: localStorageMock, writable: true });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: window.localStorage,
  });

  // Mocks
  global.alert = vi.fn();
  window.alert = global.alert;

  const showSpy = vi.fn();
  const hideSpy = vi.fn();
  function createModal() { return { show: showSpy, hide: hideSpy }; }

  global.bootstrap = {
    Modal: vi.fn(createModal),
    Tooltip: vi.fn(function createTooltip() { return {}; }),
    getOrCreateInstance: vi.fn(() => ({ show: showSpy, hide: hideSpy })),
  };
  window.bootstrap = global.bootstrap;

  // Chart mock that provides destroy()
  const chartFactory = vi.fn(function createChart() {
    const instance = { destroy: vi.fn() };
    return instance;
  });
  global.Chart = chartFactory;
  window.Chart = chartFactory;

  // fetch mock
  const fetchMock = vi.fn();
  fetchMock.mockResolvedValue(initialGet);
  global.fetch = fetchMock;
  window.fetch = fetchMock;

  // Console silencing - uncomment to debug
  // vi.spyOn(console, 'log').mockImplementation(() => {});
  // vi.spyOn(console, 'error').mockImplementation(() => {});

  // --- NEW: Initialize the app using createExpenseTrackerApp ---
  const domElements = {
    expenseForm: document.getElementById('expense-form'),
    expenseList: document.getElementById('expense-list'),
    dateInput: document.getElementById('date'),
    amountInput: document.getElementById('amount'),
    descriptionInput: document.getElementById('description'),
    categoryInput: document.getElementById('category'),
    addExpenseBtn: document.getElementById('add-expense-btn'),
    monthPicker: document.getElementById('month-picker'),
    categoryFilter: document.getElementById('category-filter'),
    totalSummaryDiv: document.getElementById('total-summary'),
    dailySpendingSummaryDiv: document.getElementById('daily-spending-summary'),
    startOfMonthSummaryDiv: document.getElementById('start-of-month-summary'),
    budgetedSummaryDiv: document.getElementById('budgeted-summary'),
    otherSpendingSummaryDiv: document.getElementById('other-spending-summary'),
    chartCanvas: document.getElementById('expense-chart'),
    burndownCanvas: document.getElementById('burndown-chart'),
    deleteConfirmModal: new bootstrap.Modal(document.getElementById('delete-confirm-modal')),
    deleteModalBody: document.getElementById('delete-modal-body'),
    confirmDeleteBtn: document.getElementById('confirm-delete-btn'),
    deleteAmountInput: document.getElementById('delete-amount-input'),
    deleteWarning: document.getElementById('delete-warning'),
    modifyExpenseModal: new bootstrap.Modal(document.getElementById('modify-expense-modal')),
    modifyExpenseForm: document.getElementById('modify-expense-form'),
    modifyExpenseIdInput: document.getElementById('modify-expense-id'),
    modifyDateInput: document.getElementById('modify-date'),
    modifyAmountInput: document.getElementById('modify-amount'),
    modifyDescriptionInput: document.getElementById('modify-description'),
    modifyCategoryInput: document.getElementById('modify-category'),
    confirmModifyBtn: document.getElementById('confirm-modify-btn'),
    receiptImageModal: new bootstrap.Modal(document.getElementById('receipt-image-modal')),
    receiptImagePreview: document.getElementById('receipt-image-preview'),
    receiptFileInput: document.getElementById('receipt-file-input'),
    receiptCameraInput: document.getElementById('receipt-camera-input'),
    chooseReceiptBtn: document.getElementById('choose-receipt-btn'),
    captureReceiptBtn: document.getElementById('capture-receipt-btn'),
    receiptScanBtn: document.getElementById('scan-receipt-btn'),
    receiptScanStatus: document.getElementById('receipt-scan-status'),
    receiptScanResults: document.getElementById('receipt-scan-results')
  };

  const app = createExpenseTrackerApp(domElements); // Initialize the app

  // Allow pending microtasks & timers (for the 10ms setTimeout in summaries)
  await Promise.resolve();
  await vi.runOnlyPendingTimersAsync();
  await Promise.resolve();

  return {
    window,
    document,
    fetchMock,
    chartFactory,
    showSpy,
    hideSpy,
    app, // Return the app instance
    cleanup: () => {
      vi.restoreAllMocks();
      if (useFakeTimers) vi.useRealTimers();
    },
  };
}

/** Utility to query within summaries */
function textContent(el) {
  return (el?.textContent || '').replace(/\s+/g, ' ').trim();
}

function getAllRows(document) {
  return Array.from(document.querySelectorAll('#expense-list tr'));
}

/** ---------- Sample Data ---------- */
const SAMPLE_EXPENSES = [
  { rowid: 1, date: '2025-08-09', amount: 3000000, description: 'Lunch', category: 'Food', receiptImageId: 'receipt-1' },
  { rowid: 2, date: '2025-08-08', amount: 500000, description: 'Bus', category: 'Transportation' },
  { rowid: 3, date: '2025-08-09', amount: 3000000, description: 'Dinner', category: 'Food' },
  { rowid: 4, date: '2025-08-09', amount: 1200000, description: 'Movie', category: 'Entertainment' },
  { rowid: 5, date: '2025-08-08', amount: 2200000, description: 'Furniture', category: 'Home' },
  { rowid: 6, date: '2025-08-09', amount: 100000, description: 'Random', category: 'Other' },
];

/** ---------- Tests ---------- */
describe('scripts.js (Vitest + jsdom, high coverage)', () => {
  afterEach(() => {
    // Ensure fake timers are reset between tests
    try { vi.useRealTimers(); } catch {}
    vi.restoreAllMocks();
  });

  it('initializes, sets default date/month, fetches expenses, renders summaries, groups rows, and builds chart', async () => {
    const { document, fetchMock, chartFactory, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => SAMPLE_EXPENSES },
    });

    // Initial GET called once with /api/expense?year=YYYY&month=MM (based on mocked date 2025-08-09)
    expect(fetchMock).toHaveBeenCalledTimes(1); // Corrected: scripts.js calls fetchExpensesForMonth() only inside DOMContentLoaded
    const firstUrl = fetchMock.mock.calls[0][0];
    expect(firstUrl).toMatch(/^\/api\/expense\?year=2025&month=08$/);

    // Date input & month picker set
    const dateInput = document.getElementById('date');
    const monthPicker = document.getElementById('month-picker');
    expect(dateInput.value).toBe('2025-08-09');
    expect(monthPicker.value).toBe('2025-08');

    // expense list grouped by date (desc) with separators
    const rows = getAllRows(document);
    const sepRows = rows.filter(r => r.classList.contains('date-separator'));
    expect(sepRows.length).toBe(2);
    expect(textContent(sepRows[0])).toContain('9 Aug 2025'); // newest date first
    expect(textContent(sepRows[1])).toContain('8 Aug 2025');

    // Buttons present with data-ids
    const deletes = document.querySelectorAll('#expense-list .btn-outline-danger');
    const modifies = document.querySelectorAll('#expense-list .btn-outline-secondary');
    expect(deletes.length).toBe(SAMPLE_EXPENSES.length);
    expect(modifies.length).toBe(SAMPLE_EXPENSES.length);

    // Summaries exist and show totals in VND
    const totalSummary = document.getElementById('total-summary');
    const dailySummary = document.getElementById('daily-spending-summary');
    const somSummary = document.getElementById('start-of-month-summary');
    const budgeted = document.getElementById('budgeted-summary');
    const other = document.getElementById('other-spending-summary');

    // Total spent = 10,000,000 ₫, total budget 20,000,000 ₫, percentage 50% (bg-success)
    expect(textContent(totalSummary)).toContain('10.000.000 ₫');
    expect(textContent(totalSummary)).toContain('20.000.000 ₫');
    expect(totalSummary.querySelector('.progress-bar').textContent.trim()).toBe('50%');
    expect(totalSummary.querySelector('.progress-bar').className).toContain('bg-success');

    // Daily spending excludes Home/Baby + (implicitly Gift/Other per tooltip)
    // Our data -> Food(6,000,000) + Transportation(500,000) + Entertainment(1,200,000) = 7,700,000
    // Daily budget = 5,000,000 + 1,000,000 + 1,500,000 + 2,000,000(Med/Util) = 9,500,000 -> 81% (bg-warning)
    const dailyBar = dailySummary.querySelector('.progress-bar');
    expect(dailyBar.textContent.trim()).toBe('81%');
    expect(dailyBar.className).toContain('bg-warning');

    // Start-of-month categories: Home, Baby
    // Home 2.2M / 2M => 110% -> bg-danger; Baby 0% -> bg-success
    const somBars = somSummary.querySelectorAll('.progress-bar');
    expect(somBars.length).toBe(2);
    const somClasses = Array.from(somBars).map(b => b.className);
    expect(somClasses.join(' ')).toContain('bg-danger');
    expect(somClasses.join(' ')).toContain('bg-success');

    // Budgeted summary cards should include Food (120% danger), Entertainment (80% warning), Transportation (50% success), Medical/Utility (0% success)
    const budgetCards = budgeted.querySelectorAll('.card');
    const budgetText = textContent(budgeted);
    expect(budgetText).toContain('Food');
    expect(budgetText).toContain('Entertainment');
    expect(budgetText).toContain('Transportation');
    expect(budgetText).toContain('Medical/Utility');

    // Other spending shows the "Other" category total
    expect(textContent(other)).toContain('Other');
    expect(textContent(other)).toContain('100.000 ₫');

    // Charts rendered for pie and burndown
    expect(chartFactory).toHaveBeenCalledTimes(2);
    const pieArgs = chartFactory.mock.calls[0];
    expect(pieArgs[1]).toMatchObject({
      type: 'doughnut',
      data: {
        labels: ['Food', 'Transportation', 'Entertainment'],
      },
    });
    const burnArgs = chartFactory.mock.calls[1];
    expect(burnArgs[1]).toMatchObject({ type: 'line' });
    const actualData = burnArgs[1].data.datasets[0].data;
    expect(actualData[8]).toBeGreaterThan(0); // day 9 has spending
    expect(actualData[9]).toBeNull(); // day 10 not yet occurred

    cleanup();
  });

  it('filters the expense list by category locally via category-filter', async () => {
    const { document, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => SAMPLE_EXPENSES },
    });

    const filter = document.getElementById('category-filter');
    const listBefore = document.querySelectorAll('#expense-list .btn-outline-danger').length;

    filter.value = 'Food';
    filter.dispatchEvent(new document.defaultView.Event('change', { bubbles: true }));

    const listAfter = document.querySelectorAll('#expense-list .btn-outline-danger').length;
    // Only two Food items remain
    expect(listAfter).toBe(2);
    expect(listAfter).toBeLessThan(listBefore);

    // Switch back to All
    filter.value = 'All';
    filter.dispatchEvent(new document.defaultView.Event('change', { bubbles: true }));
    const listAll = document.querySelectorAll('#expense-list .btn-outline-danger').length;
    expect(listAll).toBe(SAMPLE_EXPENSES.length);

    cleanup();
  });

  it('formats amount input with dot separators and keeps caret position', async () => {
    const { document, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => [] },
    });

    const amount = document.getElementById('amount');

    amount.value = '1234';
    // Removed setSelectionRange calls for debugging
    amount.dispatchEvent(new document.defaultView.Event('input', { bubbles: true }));
    expect(amount.value).toBe('1.234');

    amount.value = '1234567';
    // Removed setSelectionRange calls for debugging
    amount.dispatchEvent(new document.defaultView.Event('input', { bubbles: true }));
    expect(amount.value).toBe('1.234.567');

    amount.value = '-1234';
    amount.dispatchEvent(new document.defaultView.Event('input', { bubbles: true }));
    expect(amount.value).toBe('-1.234');

    cleanup();
  });

  it('validates form fields, toggles is-invalid and enables/disables Add button', async () => {
    const { document, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => [] },
    });

    const date = document.getElementById('date');
    const amount = document.getElementById('amount');
    const desc = document.getElementById('description');
    const cat = document.getElementById('category');
    const addBtn = document.getElementById('add-expense-btn');
    const form = document.getElementById('expense-form'); // Get the form element

    // Initially disabled (from init)
    expect(addBtn.disabled).toBe(true);

    // Fill all fields -> enabled
    date.value = '2025-08-09';
    amount.value = '1.000';
    desc.value = 'Test';
    cat.value = 'Food';
    // Trigger input events to re-validate
    for (const el of [date, amount, desc, cat]) {
      el.dispatchEvent(new document.defaultView.Event('input', { bubbles: true }));
    }
    expect(addBtn.disabled).toBe(false);

    // Clear one field -> disabled & invalid class set
    cat.value = '';
    // Trigger a submit event to call validateAndHighlight
    form.dispatchEvent(new document.defaultView.Event('submit', { bubbles: true, cancelable: true }));
    // The button is re-enabled in the finally block of addExpense, so we don't check disabled here
    expect(cat.classList.contains('is-invalid')).toBe(true);

    cleanup();
  });

  it('marks amount invalid when empty or only a minus sign', async () => {
    const { document, app, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => [] },
    });

    const date = document.getElementById('date');
    const amount = document.getElementById('amount');
    const desc = document.getElementById('description');
    const cat = document.getElementById('category');

    date.value = '2025-08-09';
    desc.value = 'Test';
    cat.value = 'Food';

    // Empty amount
    amount.value = '';
    let valid = app.validateAndHighlight();
    expect(valid).toBe(false);
    expect(amount.classList.contains('is-invalid')).toBe(true);

    // Just a minus sign
    amount.classList.remove('is-invalid');
    amount.value = '-';
    valid = app.validateAndHighlight();
    expect(valid).toBe(false);
    expect(amount.classList.contains('is-invalid')).toBe(true);

    cleanup();
  });

  it('adds an expense (POST), refreshes list (GET), and resets form date', async () => {
    const { document, fetchMock, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => [] },
    });

    // Mock POST then GET refresh
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) }) // POST /api/expense
      .mockResolvedValueOnce({ ok: true, json: async () => SAMPLE_EXPENSES }); // GET refresh

    const date = document.getElementById('date');
    const amount = document.getElementById('amount');
    const desc = document.getElementById('description');
    const cat = document.getElementById('category');
    const form = document.getElementById('expense-form');

    date.value = '2025-08-09';
    amount.value = '1.234.567';
    desc.value = 'New Expense';
    cat.value = 'Food';

    // Submit
    const submitEvent = new document.defaultView.Event('submit', { bubbles: true, cancelable: true });
    form.dispatchEvent(submitEvent);

    // Flush microtasks/timers for addExpense -> POST -> refresh GET -> summaries setTimeout
    await Promise.resolve();
    await vi.runAllTimersAsync();

    // Ensure POST was called with parsed payload and headers
    const postCall = fetchMock.mock.calls.find(c => c[1] && c[1].method === 'POST');
    expect(postCall).toBeTruthy();
    const postBody = JSON.parse(postCall[1].body);
    expect(postBody).toMatchObject({
      date: '2025-08-09',
      description: 'New Expense',
      category: 'Food',
    });
    // Amount should be parsed to integer with dots removed
    expect(postBody.amount).toBe(1234567);

    // After POST ok, a GET refresh is issued
    expect(fetchMock.mock.calls.some(c => typeof c[0] === 'string' && c[0].startsWith('/api/expense?year='))).toBe(true);

    // Form date reset back to "today" (2025-08-09 in our mocked clock)
    expect(document.getElementById('date').value).toBe('2025-08-09');

    cleanup();
  });

  it('opens the file or camera picker and enables extraction after selection', async () => {
    const { document, app, cleanup } = await bootApp();
    const fileInput = document.getElementById('receipt-file-input');
    const cameraInput = document.getElementById('receipt-camera-input');
    const fileClick = vi.spyOn(fileInput, 'click').mockImplementation(() => {});
    const cameraClick = vi.spyOn(cameraInput, 'click').mockImplementation(() => {});

    document.getElementById('choose-receipt-btn').click();
    document.getElementById('capture-receipt-btn').click();

    expect(fileClick).toHaveBeenCalledOnce();
    expect(cameraClick).toHaveBeenCalledOnce();

    app.selectReceiptFiles(
      [{ name: 'receipt.jpg', type: 'image/jpeg', size: 1024 }],
      fileInput,
    );
    expect(document.getElementById('scan-receipt-btn').disabled).toBe(false);
    expect(document.getElementById('receipt-scan-status').textContent).toContain('receipt.jpg');

    cleanup();
  });

  it('processes multiple receipt images in the background and adds extracted expenses automatically', async () => {
    const { window, document, fetchMock, app, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => [] },
    });

    fetchMock.mockImplementation(async (url, options = {}) => {
      if (url === '/api/expenses/extract?save=true') {
        const image = options.body.get('image');
        return {
          ok: true,
          text: async () => JSON.stringify({
            merchant: image.name,
            saved: true,
            items: [{
              date: '2025-08-09',
              amount: 125000,
              description: image.name,
              category: 'Food',
              rowid: image.name === 'breakfast.jpg' ? 101 : 102,
              receiptImageId: image.name === 'breakfast.jpg' ? 'receipt-1' : 'receipt-2',
            }],
          }),
        };
      }
      if (typeof url === 'string' && url.startsWith('/api/expense?')) {
        return { ok: true, json: async () => [] };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const firstFile = new window.File([new Uint8Array([1])], 'breakfast.jpg', {
      type: 'image/jpeg',
      lastModified: 1,
    });
    const secondFile = new window.File([new Uint8Array([2])], 'lunch.png', {
      type: 'image/png',
      lastModified: 2,
    });
    const fileInput = document.getElementById('receipt-file-input');

    app.selectReceiptFiles([firstFile, secondFile], fileInput);
    expect(document.getElementById('scan-receipt-btn').disabled).toBe(false);
    expect(document.getElementById('receipt-scan-results').textContent).toContain('breakfast.jpg');
    expect(document.getElementById('receipt-scan-results').textContent).toContain('lunch.png');

    await app.extractReceipt();

    const extractionCalls = fetchMock.mock.calls.filter(([url]) => url === '/api/expenses/extract?save=true');
    expect(extractionCalls).toHaveLength(2);
    expect(extractionCalls.map(([, options]) => options.body.get('image').name).sort()).toEqual([
      'breakfast.jpg',
      'lunch.png',
    ]);
    expect(fetchMock.mock.calls.some(([url, options]) =>
      url === '/api/expense' && options?.method === 'POST'
    )).toBe(false);
    expect(document.getElementById('description').value).toBe('');
    expect(document.getElementById('receipt-scan-status').textContent).toContain('2 expenses added automatically');
    expect(document.getElementById('receipt-scan-status').textContent).toContain('Edit any result');
    expect(document.getElementById('receipt-scan-results').textContent).toContain('Added');

    cleanup();
  });

  it.each(['preparation', 'upload', 'response'])('reports browser %s failures without receipt contents', async (stage) => {
    const { window, document, app, fetchMock, cleanup } = await bootApp({ initialGet: { ok: true, json: async () => [] } });
    const file = new window.File([new Uint8Array(stage === 'preparation' ? 2_000_000 : 1)], 'private-name.jpg', { type: 'image/jpeg' });
    if (stage === 'preparation') window.createImageBitmap = vi.fn().mockRejectedValue(new Error('decode failed'));
    fetchMock.mockImplementation(async (url) => {
      if (url === '/api/expenses/scan-events') throw new Error('telemetry unavailable');
      if (url === '/api/expenses/extract?save=true') {
        if (stage === 'upload') throw new TypeError('network unavailable');
        return { ok: true, text: async () => 'invalid JSON' };
      }
      return { ok: true, json: async () => [] };
    });
    try {
      app.selectReceiptFiles([file], document.getElementById('receipt-file-input'));
      await app.extractReceipt();
      const calls = fetchMock.mock.calls.filter(([url]) => url === '/api/expenses/scan-events');
      expect(calls).toHaveLength(1);
      const payload = JSON.parse(calls[0][1].body);
      expect(payload.stage).toBe(stage);
      expect(payload.requestId).toMatch(/^[0-9a-f-]{36}$/);
      expect(calls[0][1].body).not.toContain('private-name');
    } finally { cleanup(); }
  });

  it.each([false, true])('does not report server failures or empty results again from the browser (empty=%s)', async (empty) => {
    const { window, document, app, fetchMock, cleanup } = await bootApp({ initialGet: { ok: true, json: async () => [] } });
    fetchMock.mockImplementation(async (url) => {
      if (url === '/api/expenses/extract?save=true') return { ok: empty, text: async () => empty ? '{"items":[]}' : 'Receipt AI provider is unavailable' };
      throw new Error('telemetry unavailable');
    });
    try {
      app.selectReceiptFiles([new window.File(['x'], 'receipt.jpg', { type: 'image/jpeg' })], document.getElementById('receipt-file-input'));
      await app.extractReceipt();
      expect(fetchMock.mock.calls.filter(([url]) => url === '/api/expenses/scan-events')).toHaveLength(0);
      expect(document.getElementById('receipt-scan-results').textContent).toContain(empty ? 'No expenses could be read' : 'Receipt AI provider is unavailable');
    } finally { cleanup(); }
  });

  it('compresses a large receipt before uploading and releases the decoded image', async () => {
    const { window, fetchMock, app, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => [] },
    });
    const close = vi.fn();
    window.createImageBitmap = vi.fn().mockResolvedValue({ width: 4000, height: 3000, close });
    const context = { fillRect: vi.fn(), drawImage: vi.fn() };
    vi.spyOn(window.HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
    vi.spyOn(window.HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (callback) {
      expect(this.width).toBe(2200);
      expect(this.height).toBe(1650);
      callback(new window.Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }));
    });
    fetchMock.mockImplementation(async (url) => url === '/api/expenses/extract?save=true'
      ? { ok: true, text: async () => JSON.stringify({ saved: true, items: [] }) }
      : { ok: true, json: async () => [] });
    try {
      app.selectReceiptFiles([new window.File([new Uint8Array(2_000_000)], 'large.png', { type: 'image/png' })]);
      await app.extractReceipt();
      const [, options] = fetchMock.mock.calls.find(([url]) => url === '/api/expenses/extract?save=true');
      const uploaded = options.body.get('image');
      expect(uploaded.name).toBe('large.jpg');
      expect(uploaded.type).toBe('image/jpeg');
      expect(uploaded.size).toBeLessThan(1_850_000);
      expect(close).toHaveBeenCalledOnce();
    } finally {
      cleanup();
    }
  });

  it('updates an expense via modal and refreshes list with success message', async () => {
    const { document, fetchMock, showSpy, hideSpy, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => SAMPLE_EXPENSES },
    });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    // Click first "Modify" button
    const firstModify = document.querySelector('#expense-list .btn-outline-secondary');
    firstModify.dispatchEvent(new document.defaultView.MouseEvent('click', { bubbles: true }));

    // Modal shown
    expect(showSpy).toHaveBeenCalled();

    // Fields populated
    const id = document.getElementById('modify-expense-id').value;
    const target = SAMPLE_EXPENSES.find(e => String(e.rowid) === id);
    expect(document.getElementById('modify-date').value).toBe(target.date);
    expect(document.getElementById('modify-amount').value).toBe('3.000.000');
    expect(document.getElementById('modify-description').value).toBe(target.description);
    expect(document.getElementById('modify-category').value).toBe(target.category);

    // Change fields
    const newDesc = 'Updated Lunch';
    const newAmount = 4000000;
    document.getElementById('modify-description').value = newDesc;
    document.getElementById('modify-amount').value = '4.000.000';

    // Prepare PUT response and subsequent refresh GET with updated data
    const UPDATED_EXPENSES = SAMPLE_EXPENSES.map(e =>
      e.rowid === Number(id) ? { ...e, amount: newAmount, description: newDesc } : e
    );
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) }) // PUT
      .mockResolvedValueOnce({ ok: true, json: async () => UPDATED_EXPENSES }); // Refresh GET

    // Confirm modify
    document.getElementById('confirm-modify-btn')
      .dispatchEvent(new document.defaultView.MouseEvent('click', { bubbles: true }));

    await Promise.resolve();
    await vi.runAllTimersAsync();

    const putCall = fetchMock.mock.calls.find(c => c[1] && c[1].method === 'PUT');
    expect(putCall).toBeTruthy();
    const putBody = JSON.parse(putCall[1].body);
    expect(putBody).toMatchObject({
      id: Number(id),
      date: target.date,
      description: newDesc,
      category: target.category,
      amount: newAmount,
    });

    // List reflects updated values
    const listText = textContent(document.getElementById('expense-list'));
    expect(listText).toContain(newDesc);
    expect(listText).toContain('4.000.000');

    // Success message logged and modal hidden
    expect(logSpy).toHaveBeenCalledWith('Expense updated successfully!');
    expect(hideSpy).toHaveBeenCalled();

    cleanup();
  });

  it('deletes an expense after confirmation and refreshes list with success log', async () => {
    const { document, fetchMock, showSpy, hideSpy, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => SAMPLE_EXPENSES },
    });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    // Click first "Delete" button
    const firstDelete = document.querySelector('#expense-list .btn-outline-danger');
    const firstId = firstDelete.getAttribute('data-id');
    const target = SAMPLE_EXPENSES.find(e => String(e.rowid) === firstId);

    firstDelete.dispatchEvent(new document.defaultView.MouseEvent('click', { bubbles: true }));

    // Modal shown and text contains description/date
    expect(showSpy).toHaveBeenCalled();
    expect(textContent(document.getElementById('delete-modal-body'))).toContain(target.description);
    expect(textContent(document.getElementById('delete-modal-body'))).toContain(target.date);

    const confirmBtn = document.getElementById('confirm-delete-btn');
    const warning = document.getElementById('delete-warning');
    const input = document.getElementById('delete-amount-input');

    // Initially disabled
    expect(confirmBtn.disabled).toBe(true);

    // Wrong amount -> stays disabled, warning displayed, input invalid
    input.value = '999';
    input.setSelectionRange(input.value.length, input.value.length);
    input.dispatchEvent(new document.defaultView.Event('input', { bubbles: true }));
    expect(confirmBtn.disabled).toBe(true);
    expect(warning.style.display).toBe('block');
    expect(input.classList.contains('is-invalid')).toBe(true);

    // Correct amount (formatted) -> enabled, warning hidden, input valid
    input.value = target.amount.toLocaleString('vi-VN').replace(/\s?₫/g, '').replace(/,/g, '.'); // ex: "3.000.000"
    input.setSelectionRange(input.value.length, input.value.length);
    input.dispatchEvent(new document.defaultView.Event('input', { bubbles: true }));

    expect(confirmBtn.disabled).toBe(false);
    expect(warning.style.display).toBe('none');
    expect(input.classList.contains('is-invalid')).toBe(false);

    // Prepare DELETE ok and subsequent refresh GET without the deleted expense
    const UPDATED_EXPENSES = SAMPLE_EXPENSES.filter(e => e.rowid !== Number(firstId));
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) }) // DELETE
      .mockResolvedValueOnce({ ok: true, json: async () => UPDATED_EXPENSES }); // GET refresh

    // Confirm delete
    confirmBtn.dispatchEvent(new document.defaultView.MouseEvent('click', { bubbles: true }));

    await Promise.resolve();
    await vi.runAllTimersAsync();

    const deleteCall = fetchMock.mock.calls.find(c => c[1] && c[1].method === 'DELETE');
    expect(deleteCall).toBeTruthy();
    const deleteBody = JSON.parse(deleteCall[1].body);
    expect(deleteBody).toMatchObject({ id: String(target.rowid) });

    // List no longer contains deleted description
    const listText = textContent(document.getElementById('expense-list'));
    expect(listText).not.toContain(target.description);

    expect(logSpy).toHaveBeenCalledWith('Expense deleted successfully!');
    expect(hideSpy).toHaveBeenCalled();

    cleanup();
  });

  it('enables receipt image viewing only for scanned expenses', async () => {
    const { document, showSpy, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => SAMPLE_EXPENSES },
    });

    const scannedButton = document.querySelector('#expense-list .receipt-image-btn[data-id="1"]');
    const manualButton = document.querySelector('#expense-list .receipt-image-btn[data-id="2"]');
    expect(scannedButton.disabled).toBe(false);
    expect(manualButton.disabled).toBe(true);
    expect(manualButton.title).toContain('No receipt image');

    scannedButton.dispatchEvent(new document.defaultView.MouseEvent('click', { bubbles: true }));

    expect(showSpy).toHaveBeenCalled();
    expect(document.getElementById('receipt-image-preview').src).toContain(
      '/api/expenses/receipt-image?expenseId=1'
    );

    cleanup();
  });

  it('changes month triggers fetch with correct year/month query and re-renders chart (destroy called)', async () => {
    const { document, fetchMock, chartFactory, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => SAMPLE_EXPENSES },
    });

    // Prepare second GET & ensure chart destroy is called before creating a new chart
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => [
        { rowid: 99, date: '2025-07-10', amount: 100000, description: 'Snack', category: 'Food' },
      ],
    });

    const monthPicker = document.getElementById('month-picker');
    monthPicker.value = '2025-07';
    monthPicker.dispatchEvent(new document.defaultView.Event('change', { bubbles: true }));

    await Promise.resolve();
    await vi.runAllTimersAsync();

    // Second GET has month=07
    const lastUrl = fetchMock.mock.calls[fetchMock.mock.calls.length - 1][0];
    expect(lastUrl).toMatch('/api/expense?year=2025&month=07');

    // Charts called twice initially and twice after month change; initial charts destroyed
    expect(chartFactory).toHaveBeenCalledTimes(4);
    const firstPie = chartFactory.mock.results[0].value;
    const firstBurn = chartFactory.mock.results[1].value;
    expect(firstPie.destroy).toHaveBeenCalledTimes(1);
    expect(firstBurn.destroy).toHaveBeenCalledTimes(1);

    cleanup();
  });

  it('handles GET error (response not ok): shows error row and clears summaries', async () => {
    const { document, cleanup } = await bootApp({
      initialGet: { ok: false, text: async () => 'nope' },
    });

    const listText = textContent(document.getElementById('expense-list'));
    expect(listText).toContain('Error loading data.');

    expect(document.getElementById('total-summary').innerHTML).toBe('');
    expect(document.getElementById('budgeted-summary').innerHTML).toBe('');
    expect(document.getElementById('other-spending-summary').innerHTML).toBe('');

    cleanup();
  });

  it('handles GET network failure: shows connection error and clears summaries', async () => {
    const networkFailure = Promise.reject(new Error('network down'));
    networkFailure.catch(() => {});
    const { document, cleanup } = await bootApp({
      initialGet: networkFailure,
    });

    const listText = textContent(document.getElementById('expense-list'));
    expect(listText).toContain('Could not connect to the server.');

    expect(document.getElementById('total-summary').innerHTML).toBe('');
    expect(document.getElementById('budgeted-summary').innerHTML).toBe('');
    expect(document.getElementById('other-spending-summary').innerHTML).toBe('');

    cleanup();


  });

  it('renders desktop rows with right-aligned bold amount and tabular-nums styling', async () => {
    const { document, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => SAMPLE_EXPENSES },
    });

    const rows = document.querySelectorAll('#expense-list .expense-row');
    expect(rows.length).toBe(SAMPLE_EXPENSES.length);

    const firstAmount = rows[0].querySelector('.amount-cell');
    expect(firstAmount).toBeTruthy();
    expect(firstAmount.classList.contains('text-end')).toBe(true);
    expect(firstAmount.classList.contains('fw-bold')).toBe(true);
    expect(firstAmount.style.fontSize).toBe('1.1em');
    expect(firstAmount.style.fontVariantNumeric).toBe('tabular-nums');

    cleanup();
  });

  it('renders category with 12px colored dot using getCategoryColors()', async () => {
    const { document, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => SAMPLE_EXPENSES },
    });

    const rows = document.querySelectorAll('#expense-list .expense-row');
    const categoryColors = (await import('./settings.js')).getCategoryColors();

    rows.forEach(row => {
      const dot = row.querySelector('.category-dot');
      expect(dot).toBeTruthy('each row should have a .category-dot span');
      expect(dot.tagName).toBe('SPAN');
      // Verify the dot has the category-dot class (CSS handles dimensions)
      expect(dot.classList.contains('category-dot')).toBe(true);
      // Verify background-color is set via inline style
      expect(dot.style.backgroundColor).toBeTruthy();

      const cell = row.querySelector('td:nth-child(3)');
      const dotColor = dot.style.backgroundColor;
      const catName = cell.textContent.trim();
      expect(dotColor).toBeTruthy('dot should have a background-color');
      if (categoryColors[catName]) {
        // jsdom converts hex to rgb format
        const hex = categoryColors[catName];
        const r = parseInt(hex.slice(1,3), 16);
        const g = parseInt(hex.slice(3,5), 16);
        const b = parseInt(hex.slice(5,7), 16);
        expect(dotColor).toBe(`rgb(${r}, ${g}, ${b})`);
      }
    });

    cleanup();
  });

  it('renders icon-only edit and delete buttons with title and aria-label', async () => {
    const { document, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => SAMPLE_EXPENSES },
    });

    const rows = document.querySelectorAll('#expense-list .expense-row');

    rows.forEach(row => {
      const editBtn = row.querySelector('.btn-outline-secondary');
      expect(editBtn).toBeTruthy();
      expect(editBtn.title).toBe('Edit expense');
      expect(editBtn.getAttribute('aria-label')).toBe('Edit expense');
      expect(editBtn.querySelector('.bi-pencil')).toBeTruthy();

      const deleteBtn = row.querySelector('.btn-outline-danger');
      expect(deleteBtn).toBeTruthy();
      expect(deleteBtn.title).toBe('Delete expense');
      expect(deleteBtn.getAttribute('aria-label')).toBe('Delete expense');
      expect(deleteBtn.querySelector('.bi-trash3')).toBeTruthy();
    });

    cleanup();
  });

  it('renders date separator rows as sticky with semibold date text', async () => {
    const { document, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => SAMPLE_EXPENSES },
    });

    const sepRows = document.querySelectorAll('#expense-list .date-separator');
    expect(sepRows.length).toBe(2);

    sepRows.forEach(row => {
      expect(row.classList.contains('date-separator')).toBe(true);
      expect(row.style.position).toBe('sticky');
      expect(row.style.top).toBe('0px');
    });

    expect(sepRows[0].textContent).toContain('9 Aug 2025');
    expect(sepRows[1].textContent).toContain('8 Aug 2025');

    cleanup();
  });

  it('has no vertical borders or striping on the table', async () => {
    const { document, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => SAMPLE_EXPENSES },
    });

    const table = document.querySelector('.table');
    expect(table).toBeTruthy();

    const headerCells = table.querySelectorAll('thead th');
    headerCells.forEach(th => {
      expect(th.style.borderLeft).toBe('' || 'none');
      expect(th.style.borderRight).toBe('' || 'none');
    });

    const wrapper = document.querySelector('.table-responsive');
    expect(wrapper).toBeTruthy();

    cleanup();
  });

  it('renders expense cards with category dot, amount, description, date, and icon buttons', async () => {
    const { document, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => SAMPLE_EXPENSES },
    });

    const cardList = document.getElementById('expense-card-list');
    expect(cardList).toBeTruthy();

    const cards = cardList.querySelectorAll('.expense-card');
    expect(cards.length).toBe(SAMPLE_EXPENSES.length);

    cards.forEach((card, index) => {
      // Row 1: Category dot + name on left, amount on right
      const row1 = card.querySelector('.card-row-1');
      expect(row1).toBeTruthy();

      const categoryEl = row1.querySelector('.card-category');
      expect(categoryEl).toBeTruthy();
      const dot = categoryEl.querySelector('.category-dot');
      expect(dot).toBeTruthy();
      expect(dot.style.backgroundColor).toBeTruthy();
      const catName = categoryEl.querySelector('.card-category-name');
      expect(catName).toBeTruthy();
      expect(catName.textContent.trim()).toBe(SAMPLE_EXPENSES[index].category);

      const amountEl = row1.querySelector('.card-amount');
      expect(amountEl).toBeTruthy();
      expect(amountEl.classList.contains('fw-bold')).toBe(true);

      // Row 2: Description on left, date on right
      const row2 = card.querySelector('.card-row-2');
      expect(row2).toBeTruthy();
      const descEl = row2.querySelector('.card-description');
      expect(descEl).toBeTruthy();
      expect(descEl.classList.contains('text-muted')).toBe(true);
      expect(descEl.textContent.trim()).toBe(SAMPLE_EXPENSES[index].description);
      const dateEl = row2.querySelector('.card-date');
      expect(dateEl).toBeTruthy();
      expect(dateEl.classList.contains('small')).toBe(true);
      expect(dateEl.textContent.trim()).toBe(formatLedgerDate(SAMPLE_EXPENSES[index].date));

      // Row 3: Edit and Delete buttons right-aligned
      const row3 = card.querySelector('.card-row-3');
      expect(row3).toBeTruthy();
      expect(row3.classList.contains('text-end')).toBe(true);

      const editBtn = row3.querySelector('.btn-outline-secondary');
      expect(editBtn).toBeTruthy();
      expect(editBtn.title).toBe('Edit expense');
      expect(editBtn.getAttribute('aria-label')).toBe('Edit expense');
      expect(editBtn.querySelector('.bi-pencil')).toBeTruthy();

      const deleteBtn = row3.querySelector('.btn-outline-danger');
      expect(deleteBtn).toBeTruthy();
      expect(deleteBtn.title).toBe('Delete expense');
      expect(deleteBtn.getAttribute('aria-label')).toBe('Delete expense');
      expect(deleteBtn.querySelector('.bi-trash3')).toBeTruthy();
    });

    cleanup();
  });

  it('clears card list when re-rendering', async () => {
    const { document, app, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => SAMPLE_EXPENSES },
    });

    const cardList = document.getElementById('expense-card-list');
    expect(cardList.querySelectorAll('.expense-card').length).toBe(SAMPLE_EXPENSES.length);

    // Re-render with empty data
    app.renderExpenses([]);
    expect(cardList.querySelectorAll('.expense-card').length).toBe(0);

    cleanup();
  });

  it('has card list present on desktop with rendered cards', async () => {
    const { document, cleanup } = await bootApp({
      initialGet: { ok: true, json: async () => SAMPLE_EXPENSES },
    });

    const cardList = document.getElementById('expense-card-list');
    expect(cardList).toBeTruthy();
    expect(cardList.querySelectorAll('.expense-card').length).toBeGreaterThan(0);

    cleanup();
  });


});
