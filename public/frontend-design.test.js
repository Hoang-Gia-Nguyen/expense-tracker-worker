import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { CHART_PALETTE } from './palette.js';
import { initAppShell, initDisclosurePanels, closeAppShell } from './ui.js';
import { enhanceChartAccessibility } from './chartA11y.js';
import { getChartAnimationConfig } from './chartTheme.js';

const ROOT = process.cwd();
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const pages = {
  expense: { active: '/expense', h1: 'Expenses' },
  summary: { active: '/summary', h1: 'Summary' },
  insights: { active: '/insights', h1: 'Spending insights' },
  'big-expenses': { active: '/big-expenses', h1: 'Big expenses' },
  investments: { active: '/investments', h1: 'Investments' },
};

function luminance(hex) {
  const values = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255);
  const linear = values.map(value => value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4));
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

function contrast(first, second) {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function parseTokens(css, selector) {
  const pattern = new RegExp(selector.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&') + '\\s*\\{([\\s\\S]*?)\\n\\}', 'm');
  const block = css.match(pattern);
  if (!block) return {};
  const tokens = {};
  for (const match of block[1].matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})/g)) {
    tokens[match[1]] = match[2];
  }
  return tokens;
}

describe('frontend design system', () => {
  it('keeps semantic text, button, focus, and chart colors above contrast thresholds', () => {
    const themeCss = read('public/theme.css');
    const light = parseTokens(themeCss, ':root,\n[data-bs-theme="light"]');
    const dark = parseTokens(themeCss, '[data-bs-theme="dark"]');

    for (const tokens of [light, dark]) {
      for (const name of ['canvas', 'surface', 'surface-recessed', 'ink', 'ink-muted', 'primary-solid', 'on-primary', 'success-solid', 'on-success', 'warning-solid', 'on-warning', 'danger-solid', 'on-danger', 'focus']) {
        expect(tokens['color-' + name]).toMatch(/^#[0-9a-f]{6}$/i);
      }
      expect(contrast(tokens['color-on-primary'], tokens['color-primary-solid'])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokens['color-on-success'], tokens['color-success-solid'])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokens['color-on-warning'], tokens['color-warning-solid'])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokens['color-on-danger'], tokens['color-danger-solid'])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokens['color-ink-muted'], tokens['color-surface'])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokens['color-ink-muted'], tokens['color-canvas'])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokens['color-focus'], tokens['color-canvas'])).toBeGreaterThanOrEqual(3);
      expect(contrast(tokens['color-focus'], tokens['color-surface'])).toBeGreaterThanOrEqual(3);
      expect(contrast(tokens['color-focus'], tokens['color-surface-recessed'])).toBeGreaterThanOrEqual(3);
    }

    for (const color of CHART_PALETTE) {
      expect(contrast(color, '#FFFFFF')).toBeGreaterThanOrEqual(3);
      expect(contrast(color, '#111A16')).toBeGreaterThanOrEqual(3);
    }
  });

  it('keeps responsive ledger rules, reduced motion, and quiet noninteractive cards', () => {
    const css = read('public/styles.css');
    expect(css).not.toMatch(/\.table-responsive\s*\{[^}]*display:\s*none/);
    expect(css).toContain('.expense-table-wrap');
    expect(css).toContain('.responsive-ledger tbody tr');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('transition-duration: 0.01ms !important');
    expect(css).not.toMatch(/\.card:hover/);
    expect(css).toContain('font-family: var(--font-sans)');
  });

  for (const [page, expected] of Object.entries(pages)) {
    it(page + ' page has shared accessible shell, navigation, and chart labels', () => {
      const html = read('public/' + page + '/index.html');
      const dom = new JSDOM(html);
      const document = dom.window.document;

      expect(document.documentElement.getAttribute('data-bs-theme')).toBe('light');
      expect(document.querySelector('main#main-content')).toBeTruthy();
      expect(document.querySelector('.skip-link')?.getAttribute('href')).toBe('#main-content');
      expect(document.querySelectorAll('nav .nav-link')).toHaveLength(5);
      expect(Array.from(document.querySelectorAll('nav .nav-link')).map(link => link.getAttribute('href'))).toEqual([
        '/expense', '/summary', '/insights', '/investments', '/big-expenses',
      ]);
      expect(document.querySelector('nav .nav-link[aria-current="page"]')?.getAttribute('href')).toBe(expected.active);
      expect(document.querySelector('#nav-toggle')?.getAttribute('aria-controls')).toBe('app-sidebar');
      expect(document.querySelector('#nav-toggle')?.getAttribute('aria-expanded')).toBe('false');
      expect(document.querySelector('#theme-toggle-btn')?.getAttribute('aria-label')).toMatch(/^Switch to /);
      expect(document.querySelector('#settings-btn')?.getAttribute('aria-label')).toBe('Open settings');
      expect(document.querySelector('a[href="#"]')).toBeNull();
      expect(document.querySelectorAll('h1')).toHaveLength(1);
      expect(document.querySelector('h1').textContent.trim()).toBe(expected.h1);
      expect(document.querySelector('h5, h6')).toBeNull();
      if (['expense', 'summary', 'insights'].includes(page)) {
        expect(document.querySelectorAll('canvas').length).toBeGreaterThan(0);
      }
      for (const canvas of document.querySelectorAll('canvas')) {
        expect(canvas.getAttribute('role')).toBe('img');
        expect(canvas.getAttribute('aria-label')).toBeTruthy();
      }
      expect(html).toContain('Be+Vietnam+Pro');
      expect(html).not.toContain('family=Inter');
    });
  }

  it('mobile shell opens and closes with accessible state', () => {
    const dom = new JSDOM([
      '<header class="mobile-topbar"><button id="nav-toggle" aria-controls="app-sidebar" aria-expanded="false"></button></header>',
      '<div id="nav-backdrop" hidden></div>',
      '<nav id="app-sidebar"><a href="/expense">Expenses</a><button data-nav-close>Close</button></nav>',
    ].join(''), { url: 'http://localhost/' });
    Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: dom.window });
    Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: dom.window.document });
    vi.stubGlobal('getComputedStyle', dom.window.getComputedStyle.bind(dom.window));
    dom.window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));

    initAppShell();
    const toggle = document.getElementById('nav-toggle');
    const sidebar = document.getElementById('app-sidebar');
    const backdrop = document.getElementById('nav-backdrop');
    expect(sidebar.hasAttribute('inert')).toBe(true);
    toggle.click();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(sidebar.classList.contains('is-open')).toBe(true);
    expect(backdrop.hidden).toBe(false);
    expect(sidebar.hasAttribute('inert')).toBe(false);
    closeAppShell();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(sidebar.hasAttribute('inert')).toBe(true);
    expect(backdrop.hidden).toBe(true);
  });

  it('disclosure panels toggle visibility and restore trigger state on Escape', () => {
    document.body.innerHTML = [
      '<button id="toggle" data-panel-toggle="panel" aria-expanded="false">Open</button>',
      '<section id="panel" hidden><input id="focus-target" data-panel-focus><button data-panel-close>Close</button></section>',
    ].join('');
    initDisclosurePanels();
    const toggle = document.getElementById('toggle');
    const panel = document.getElementById('panel');
    toggle.click();
    expect(panel.hidden).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    panel.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(panel.hidden).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('charts expose summaries, data tables, and arrow-key tooltip navigation', () => {
    document.body.innerHTML = [
      '<section class="chart-panel">',
      '<div class="chart-container"><canvas id="chart"></canvas></div>',
      '<p data-chart-summary="chart"></p>',
      '<details class="chart-data"><summary>View chart data</summary><div data-chart-data="chart"></div></details>',
      '</section>',
    ].join('');
    const canvas = document.getElementById('chart');
    const setTooltip = vi.fn();
    const chart = {
      data: { labels: ['Food', 'Home'], datasets: [{ data: [100, 200] }] },
      config: { type: 'line' },
      getDatasetMeta: () => ({ data: [{ tooltipPosition: () => ({ x: 10, y: 20 }) }, { tooltipPosition: () => ({ x: 30, y: 40 }) }] }),
      tooltip: { setActiveElements: setTooltip },
      setActiveElements: vi.fn(),
      update: vi.fn(),
    };

    enhanceChartAccessibility(chart, canvas, {
      summary: 'Food 100, Home 200.',
      columns: ['Category', 'Amount'],
      rows: [['Food', '100'], ['<script>bad</script>', '200']],
    });

    expect(canvas.getAttribute('role')).toBe('img');
    expect(canvas.getAttribute('tabindex')).toBe('0');
    expect(canvas.getAttribute('aria-label')).toBe('Food 100, Home 200.');
    expect(document.querySelector('[data-chart-summary="chart"]').textContent).toBe('Food 100, Home 200.');
    expect(document.querySelector('[data-chart-data="chart"] table')).toBeTruthy();
    expect(document.querySelector('[data-chart-data="chart"] script')).toBeNull();
    expect(document.querySelector('[data-chart-data="chart"]').textContent).toContain('<script>bad</script>');

    canvas.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(setTooltip).toHaveBeenCalledWith([{ datasetIndex: 0, index: 1 }], { x: 30, y: 40 });
    canvas.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(setTooltip).toHaveBeenLastCalledWith([], { x: 0, y: 0 });
  });

  it('disables chart animation when reduced motion is requested', () => {
    window.matchMedia = vi.fn(() => ({ matches: true }));
    expect(getChartAnimationConfig()).toBe(false);
    window.matchMedia = vi.fn(() => ({ matches: false }));
    expect(getChartAnimationConfig()).toMatchObject({ duration: 350 });
  });
});

