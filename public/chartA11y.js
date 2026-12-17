import { escapeHtml } from './escapeHtml.js';

function buildTable(columns, rows) {
  const head = columns.map((column) => '<th scope="col">' + escapeHtml(column) + '</th>').join('');
  const body = rows.map((row) => {
    return '<tr>' + row.map((cell) => '<td>' + escapeHtml(cell) + '</td>').join('') + '</tr>';
  }).join('');
  return '<div class="table-responsive"><table class="table chart-data-table"><thead><tr>'
    + head + '</tr></thead><tbody>' + body + '</tbody></table></div>';
}

function showPoint(canvas, index) {
  const chart = canvas.__chartInstance;
  if (!chart || !chart.data || !Array.isArray(chart.data.datasets)) return;
  const datasets = chart.data.datasets;
  const active = [];
  const positions = [];

  datasets.forEach((dataset, datasetIndex) => {
    if (!Array.isArray(dataset.data) || index >= dataset.data.length) return;
    if (dataset.data[index] === null || dataset.data[index] === undefined) return;
    active.push({ datasetIndex, index });
    try {
      const meta = typeof chart.getDatasetMeta === 'function' ? chart.getDatasetMeta(datasetIndex) : null;
      const point = meta && meta.data && meta.data[index];
      const position = point && typeof point.tooltipPosition === 'function' ? point.tooltipPosition() : null;
      if (position) positions.push(position);
    } catch (_) {}
  });

  if (active.length === 0) return;
  try {
    if (chart.tooltip && typeof chart.tooltip.setActiveElements === 'function') {
      const position = positions[0] || { x: 0, y: 0 };
      chart.tooltip.setActiveElements(active, position);
    }
    if (typeof chart.setActiveElements === 'function') chart.setActiveElements(active);
    if (typeof chart.update === 'function') chart.update();
  } catch (_) {}
}

function clearPoint(canvas) {
  const chart = canvas.__chartInstance;
  if (!chart) return;
  try {
    if (chart.tooltip && typeof chart.tooltip.setActiveElements === 'function') {
      chart.tooltip.setActiveElements([], { x: 0, y: 0 });
    }
    if (typeof chart.setActiveElements === 'function') chart.setActiveElements([]);
    if (typeof chart.update === 'function') chart.update();
  } catch (_) {}
}

export function enhanceChartAccessibility(chart, canvas, options = {}) {
  const summary = options.summary || 'Chart data';
  canvas.__chartInstance = chart;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('tabindex', '0');
  canvas.setAttribute('aria-label', summary);

  const panel = canvas.closest('.chart-panel, .chart-block, .card-body') || canvas.parentElement;
  if (panel) {
    let summaryEl = panel.querySelector('[data-chart-summary="' + canvas.id + '"]');
    if (!summaryEl) {
      summaryEl = document.createElement('p');
      summaryEl.className = 'chart-summary';
      summaryEl.dataset.chartSummary = canvas.id;
      const holder = canvas.closest('.chart-container') || canvas;
      if (holder.parentElement && holder.parentElement !== document.body) {
        holder.insertAdjacentElement('afterend', summaryEl);
      }
    }
    summaryEl.textContent = summary;

    let help = panel.querySelector('[data-chart-help="' + canvas.id + '"]');
    if (!help) {
      help = document.createElement('span');
      help.className = 'visually-hidden';
      help.dataset.chartHelp = canvas.id;
      help.textContent = 'Use left and right arrow keys to inspect chart points. Press Escape to clear.';
      panel.appendChild(help);
    }

    const dataBody = panel.querySelector('[data-chart-data="' + canvas.id + '"]');
    if (dataBody && Array.isArray(options.columns) && Array.isArray(options.rows)) {
      dataBody.innerHTML = buildTable(options.columns, options.rows);
    }
  }

  if (canvas.dataset.chartKeyboard !== 'true') {
    canvas.dataset.chartKeyboard = 'true';
    canvas.addEventListener('keydown', (event) => {
      const labels = canvas.__chartInstance?.data?.labels || [];
      if (labels.length === 0) return;
      let index = Number(canvas.dataset.chartIndex || 0);
      if (!Number.isFinite(index) || index < 0 || index >= labels.length) index = 0;

      if (event.key === 'ArrowLeft') {
        index = Math.max(0, index - 1);
      } else if (event.key === 'ArrowRight') {
        index = Math.min(labels.length - 1, index + 1);
      } else if (event.key === 'Home') {
        index = 0;
      } else if (event.key === 'End') {
        index = labels.length - 1;
      } else if (event.key === 'Escape') {
        clearPoint(canvas);
        return;
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        showPoint(canvas, index);
        return;
      } else {
        return;
      }
      event.preventDefault();
      canvas.dataset.chartIndex = String(index);
      showPoint(canvas, index);
    });
  }
}
