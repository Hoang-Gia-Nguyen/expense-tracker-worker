/**
 * Insights page controller for recent spending patterns.
 */
import { applyThemeToChart, getChartAnimationConfig } from './chartTheme.js';
import { enhanceChartAccessibility } from './chartA11y.js';
import { escapeHtml, safeColor } from './escapeHtml.js';
import { formatVnd, formatCompactVnd, formatLedgerDate } from './formatters.js';
import { chartColor, SERIES_COLORS } from './palette.js';
import { getCategoryColors } from './settings.js';

function h(...parts) {
  return parts.join('');
}

function shortDate(value) {
  return formatLedgerDate(value).replace(/ \d{4}$/, '');
}

async function fetchInsights() {
  const response = await fetch('/api/insights');
  if (!response.ok) {
    throw new Error('Failed to fetch insights (' + response.status + ')');
  }
  return response.json();
}

function createDailySpendingChart(canvas, dailySeries) {
  const labels = dailySeries.map(item => shortDate(item.date));
  const data = dailySeries.map(item => item.total);
  const average = data.length > 0 ? data.reduce((sum, value) => sum + value, 0) / data.length : 0;

  const chart = new Chart(canvas, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Daily spending',
          data,
          borderColor: SERIES_COLORS.teal,
          backgroundColor: 'rgba(22, 129, 122, 0.12)',
          borderWidth: 2.5,
          tension: 0.28,
          fill: true,
          pointRadius: 2,
          pointBackgroundColor: SERIES_COLORS.teal,
        },
        {
          label: 'Daily average',
          data: new Array(data.length).fill(average),
          borderColor: SERIES_COLORS.ochre,
          borderDash: [6, 5],
          borderWidth: 2,
          pointRadius: 0,
          fill: false,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: getChartAnimationConfig(),
      interaction: { intersect: false, mode: 'index' },
      plugins: {
        legend: {
          position: 'bottom',
          labels: { boxWidth: 12, padding: 12, usePointStyle: true },
        },
        tooltip: {
          callbacks: {
            label: function (context) {
              return context.dataset.label + ': ' + formatVnd(context.parsed.y);
            },
          },
        },
      },
      scales: {
        y: {
          beginAtZero: true,
          ticks: {
            callback: function (value) {
              return formatCompactVnd(value);
            },
          },
        },
      },
    },
  });

  const total = data.reduce((sum, value) => sum + value, 0);
  const peak = Math.max(...data, 0);
  const peakIndex = data.indexOf(peak);
  enhanceChartAccessibility(chart, canvas, {
    summary: 'Spending over the last 30 days totalled ' + formatVnd(total)
      + '. The highest day was ' + (labels[peakIndex] || '—') + ' at ' + formatVnd(peak)
      + '; average daily spending was ' + formatVnd(average) + '.',
    columns: ['Date', 'Spending'],
    rows: dailySeries.map(item => [formatLedgerDate(item.date), formatVnd(item.total)]),
  });
  return chart;
}

function renderOverview(container, data) {
  if (!container) return;
  const totals = data.dailySeries.map(item => item.total);
  const total = totals.reduce((sum, value) => sum + value, 0);
  const average = totals.length > 0 ? total / totals.length : 0;
  const peak = Math.max(...totals, 0);
  const peakIndex = totals.indexOf(peak);
  const peakDate = data.dailySeries[peakIndex] ? formatLedgerDate(data.dailySeries[peakIndex].date) : '—';
  const categorySpike = [...(data.categorySpikes || [])].sort((a, b) => b.percentIncrease - a.percentIncrease)[0];
  const dailySpike = [...(data.dailySpikes || [])].sort((a, b) => b.total - a.total)[0];

  let title = 'Spending looks steady';
  let copy = 'No day or category crossed its alert threshold in the last 30 days.';
  if (categorySpike) {
    title = categorySpike.category + ' is up ' + Math.round(categorySpike.percentIncrease) + '%';
    copy = formatVnd(categorySpike.current) + ' this month, compared with its six-month average.';
  } else if (dailySpike) {
    title = 'One day stood out';
    copy = peakDate + ' reached ' + formatVnd(dailySpike.total) + ', about ' + dailySpike.multiplier.toFixed(1) + ' times the daily average.';
  }

  container.innerHTML = [
    '<div class="overview-panel insight-overview-panel">',
    '<div>',
    '<p class="metric-label">What stands out</p>',
    '<h2 class="insight-lead-title">', escapeHtml(title), '</h2>',
    '<p class="insight-lead-copy">', escapeHtml(copy), '</p>',
    '</div>',
    '<div class="insight-metrics">',
    '<div class="metric-item"><span class="metric-label">30-day total</span><strong class="metric-value">', formatVnd(total), '</strong></div>',
    '<div class="metric-item"><span class="metric-label">Daily average</span><strong class="metric-value">', formatVnd(average), '</strong></div>',
    '<div class="metric-item"><span class="metric-label">Unusual days</span><strong class="metric-value">', String((data.dailySpikes || []).length), '</strong></div>',
    '</div>',
    '</div>',
  ].join('');
}

function renderDailySpikes(container, dailySpikes) {
  if (!container) return;
  if (!dailySpikes || dailySpikes.length === 0) {
    container.innerHTML = '<div class="empty-state"><p>No unusual spending days detected in the last 30 days.</p></div>';
    return;
  }
  container.innerHTML = '<div class="observation-list">' + dailySpikes.map(spike => h(
    '<article class="observation-item is-warning">',
    '<div class="observation-copy"><strong>', escapeHtml(formatLedgerDate(spike.date)), '</strong><span>', formatVnd(spike.total), '</span></div>',
    '<span class="observation-badge">', spike.multiplier.toFixed(1), '× average</span>',
    '</article>'
  )).join('') + '</div>';
}

function renderCategorySpikes(container, categorySpikes) {
  if (!container) return;
  if (!categorySpikes || categorySpikes.length === 0) {
    container.innerHTML = '<div class="empty-state"><p>No category is more than 50% above its six-month average.</p></div>';
    return;
  }
  const colors = getCategoryColors();
  container.innerHTML = '<div class="observation-list">' + categorySpikes.map((spike, index) => {
    const color = safeColor(colors[spike.category] || chartColor(index));
    return h(
      '<article class="observation-item is-danger">',
      '<div class="observation-copy"><strong><span class="category-label"><span class="category-dot" style="background-color:', color, '"></span>', escapeHtml(spike.category), '</span></strong><span>', formatVnd(spike.current), ' this month</span></div>',
      '<span class="observation-badge">+', Math.round(spike.percentIncrease), '%</span>',
      '</article>'
    );
  }).join('') + '</div>';
}

function renderTopTransactions(tbody, topTransactions) {
  if (!tbody) return;
  if (!topTransactions || topTransactions.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" class="text-center text-muted">No transactions this month.</td></tr>';
    return;
  }
  const colors = getCategoryColors();
  tbody.innerHTML = topTransactions.map((transaction, index) => {
    const color = safeColor(colors[transaction.category] || chartColor(index));
    return h(
      '<tr>',
      '<td data-label="Date">', escapeHtml(formatLedgerDate(transaction.date)), '</td>',
      '<td data-label="Description">', escapeHtml(transaction.description), '</td>',
      '<td data-label="Category"><span class="category-label"><span class="category-dot" style="background-color:', color, '"></span>', escapeHtml(transaction.category), '</span></td>',
      '<td data-label="Amount" class="text-end amount-cell fw-semibold">', formatVnd(transaction.amount), '</td>',
      '</tr>'
    );
  }).join('');
}

function updateSectionVisibility(sections) {
  Object.values(sections || {}).forEach(section => {
    if (section) section.classList.remove('d-none');
  });
}

export function createInsightsApp(elements) {
  let chartInstance = null;

  async function fetchAndRender() {
    try {
      if (elements.loadingSpinner) elements.loadingSpinner.classList.remove('d-none');
      if (elements.errorMessage) elements.errorMessage.classList.add('d-none');

      const data = await fetchInsights();
      if (elements.loadingSpinner) elements.loadingSpinner.classList.add('d-none');

      if (chartInstance && typeof chartInstance.destroy === 'function') chartInstance.destroy();
      chartInstance = createDailySpendingChart(elements.dailyChart, data.dailySeries);
      applyThemeToChart(chartInstance);

      renderOverview(elements.overview, data);
      renderDailySpikes(elements.dailySpikesContent, data.dailySpikes);
      renderCategorySpikes(elements.categorySpikesContent, data.categorySpikes);
      renderTopTransactions(elements.topTransactionsTbody, data.topTransactions);
      updateSectionVisibility(elements.sections);
    } catch (error) {
      console.error('Error fetching insights:', error);
      if (elements.loadingSpinner) elements.loadingSpinner.classList.add('d-none');
      if (elements.errorMessage) {
        elements.errorMessage.textContent = 'Could not load insights. ' + error.message;
        elements.errorMessage.classList.remove('d-none');
      }
    }
  }

  window.addEventListener('theme-changed', function () {
    applyThemeToChart(chartInstance);
  });

  return { fetchAndRender };
}
