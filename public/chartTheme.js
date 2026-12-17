/**
 * Chart theme and motion helpers shared by every chart page.
 */
import { loadSettings } from './settings.js';

function cssToken(name, fallback) {
  try {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return value || fallback;
  } catch (_) {
    return fallback;
  }
}

export function getChartTheme() {
  const settings = loadSettings();
  const isDark = settings.theme === 'dark';
  return {
    gridColor: cssToken('--color-chart-grid', isDark ? 'rgba(234, 242, 236, 0.12)' : 'rgba(23, 35, 29, 0.1)'),
    tickColor: cssToken('--color-ink-muted', isDark ? '#A5B8AD' : '#53635A'),
    legendColor: cssToken('--color-ink', isDark ? '#EAF2EC' : '#17231D'),
    titleColor: cssToken('--color-ink', isDark ? '#EAF2EC' : '#17231D'),
    tooltipBg: isDark ? '#EAF2EC' : '#17231D',
    tooltipText: isDark ? '#17231D' : '#FFFFFF',
    tooltipBorder: isDark ? '#31463B' : '#D4DFD7',
    surface: cssToken('--color-surface', isDark ? '#192720' : '#FFFFFF'),
  };
}

export function prefersReducedMotion() {
  try {
    return typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (_) {
    return false;
  }
}

export function getChartAnimationConfig() {
  if (prefersReducedMotion()) return false;
  return { duration: 350, easing: 'easeOutQuart' };
}

export function applyThemeToChart(chart) {
  if (!chart) return;
  try {
    const theme = getChartTheme();
    if (chart.options && chart.options.scales) {
      Object.values(chart.options.scales).forEach((scale) => {
        if (!scale) return;
        if (scale.grid) scale.grid.color = theme.gridColor;
        if (scale.ticks) scale.ticks.color = theme.tickColor;
        if (scale.border) scale.border.color = theme.gridColor;
      });
    }
    const plugins = chart.options && chart.options.plugins;
    if (plugins && plugins.legend && plugins.legend.labels) {
      plugins.legend.labels.color = theme.legendColor;
    }
    if (plugins && plugins.title) {
      plugins.title.color = theme.titleColor;
    }
    if (plugins && plugins.tooltip) {
      plugins.tooltip.backgroundColor = theme.tooltipBg;
      plugins.tooltip.titleColor = theme.tooltipText;
      plugins.tooltip.bodyColor = theme.tooltipText;
      plugins.tooltip.borderColor = theme.tooltipBorder;
      plugins.tooltip.borderWidth = 1;
    }
    if (chart.config && (chart.config.type === 'doughnut' || chart.config.type === 'pie')) {
      const datasets = chart.data && chart.data.datasets;
      if (Array.isArray(datasets)) {
        datasets.forEach(dataset => { dataset.borderColor = theme.surface; });
      }
    }
    if (typeof chart.update === 'function') chart.update();
  } catch (_) {
    // Mock or incomplete charts must not break theme switching.
  }
}
