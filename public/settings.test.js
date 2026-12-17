import { describe, it, expect, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { initSettings, openSettingsModal, toggleTheme, loadSettings } from './settings.js';

function mountSettings() {
  const dom = new JSDOM([
    '<!DOCTYPE html><html data-bs-theme="light"><body>',
    '<button id="theme-toggle-btn" title="Switch to dark theme" aria-label="Switch to dark mode"><i class="bi bi-sun-fill"></i><span data-theme-label>Dark mode</span></button>',
    '<button id="settings-btn"></button>',
    '</body></html>',
  ].join(''), { url: 'http://localhost/' });
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: dom.window });
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: dom.window.document });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: dom.window.localStorage });
  const modal = { show: vi.fn(), hide: vi.fn() };
  globalThis.bootstrap = {
    Modal: {
      getOrCreateInstance: vi.fn(() => modal),
      getInstance: vi.fn(() => modal),
    },
  };
  dom.window.bootstrap = globalThis.bootstrap;
  dom.window.localStorage.clear();
  return { dom, modal };
}

describe('settings interface', () => {
  it('renders responsive, labelled category and budget controls', () => {
    const { modal } = mountSettings();
    initSettings();
    openSettingsModal();

    expect(modal.show).toHaveBeenCalled();
    expect(document.querySelector('#settings-budget-list').classList.contains('settings-budget-grid')).toBe(true);
    expect(document.querySelectorAll('.settings-category-row')).toHaveLength(9);
    expect(document.querySelectorAll('.settings-budget-input')).toHaveLength(9);

    const row = document.querySelector('.settings-category-row');
    expect(row.querySelector('.settings-cat-color').getAttribute('aria-label')).toBe('Color for Food');
    expect(row.querySelector('.settings-cat-edit').hidden).toBe(true);
    expect(row.querySelector('.settings-rename-cat').getAttribute('aria-label')).toBe('Rename Food');
    expect(row.querySelector('.settings-remove-cat').getAttribute('aria-label')).toBe('Remove Food');
    expect(row.querySelector('.settings-som-cat').getAttribute('aria-label')).toContain('Food');
    expect(row.querySelector('.settings-cat-rename-input').style.width).toBe('');
    expect(document.getElementById('settings-total-budget').value).toBe('20000000');
    expect(document.getElementById('theme-light').checked).toBe(true);
  });

  it('keeps the sidebar theme control and accessible label synchronized', () => {
    mountSettings();
    initSettings();
    toggleTheme();

    const toggle = document.getElementById('theme-toggle-btn');
    expect(document.documentElement.getAttribute('data-bs-theme')).toBe('dark');
    expect(toggle.querySelector('i').classList.contains('bi-moon-fill')).toBe(true);
    expect(toggle.querySelector('[data-theme-label]').textContent).toBe('Light mode');
    expect(toggle.getAttribute('aria-label')).toBe('Switch to light mode');
    expect(loadSettings().theme).toBe('dark');
  });
});

