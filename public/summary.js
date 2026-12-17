/**
 * Summary page controller for monthly spending analysis.
 */
import { applyThemeToChart, getChartAnimationConfig } from './chartTheme.js';
import { enhanceChartAccessibility } from './chartA11y.js';
import { escapeHtml, safeColor } from './escapeHtml.js';
import { formatVnd, formatCompactVnd, formatLedgerDate, formatMonthShort } from './formatters.js';
import { chartColor, SERIES_COLORS } from './palette.js';
import { getCategoryColors, getTotalBudget } from './settings.js';

const apiBase = '/api/summary';

function h(...parts) {
  return parts.join('');
}

function parseYearMonth(year, month) {
  return new Date(Number(year), Number(month) - 1, 1);
}

function previousMonths(year, month, count) {
  const base = parseYearMonth(year, month);
  const months = [];
  for (let i = count; i >= 1; i -= 1) {
    const date = new Date(base.getFullYear(), base.getMonth() - i, 1);
    months.push(date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0'));
  }
  return months;
}

function surfaceColor() {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue('--color-surface').trim() || '#FFFFFF';
  } catch (_) {
    return '#FFFFFF';
  }
}

function categoryColorMap() {
  return getCategoryColors();
}

function resolveCategoryColor(category, index, colors) {
  return safeColor(colors[category] || chartColor(index));
}

function getDefaultMonth() {
  const now = new Date();
  const target = new Date(now);
  target.setDate(1);
  target.setMonth(target.getMonth() - 1);
  return {
    year: target.getFullYear(),
    month: String(target.getMonth() + 1).padStart(2, '0'),
    yearMonth: target.getFullYear() + '-' + String(target.getMonth() + 1).padStart(2, '0'),
  };
}

async function apiFetch(url) {
  const response = await fetch(url);
  if (!response.ok) {
    let message = 'API error: ' + response.status;
    try {
      message = await response.text();
    } catch (_) {}
    throw new Error(message);
  }
  return response.json();
}

export function createSummaryApp(dom) {
  const {
    monthPicker,
    loadingSpinner,
    errorMessage,
    statsCards,
    doughnutCanvas,
    totalCanvas,
    categoryChartsDiv,
    comparisonCanvas,
    categoryTableSection,
    categoryTableBody,
    topTransactionsSection,
    topTransactionsBody,
    ytdSection,
    ytdMonthlyCanvas,
    ytdCategoryCanvas,
    detailsPanel,
    comparisonEmpty,
  } = dom;

  let charts = [];
  let state = { year: '', month: '', categories: [], detailsRendered: false, detailsBusy: false };

  function destroyCharts() {
    charts.forEach(chart => {
      if (chart && typeof chart.destroy === 'function') chart.destroy();
    });
    charts = [];
  }

  function registerChart(chart) {
    charts.push(chart);
    applyThemeToChart(chart);
    return chart;
  }

  function showLoading() {
    if (loadingSpinner) loadingSpinner.classList.remove('d-none');
    if (errorMessage) errorMessage.classList.add('d-none');
  }

  function hideLoading() {
    if (loadingSpinner) loadingSpinner.classList.add('d-none');
  }

  function showError(message) {
    hideLoading();
    if (errorMessage) {
      errorMessage.textContent = 'Could not load summary. ' + message;
      errorMessage.classList.remove('d-none');
    }
  }

  function setupMonthPicker(onChange) {
    if (!monthPicker) return;
    const now = new Date();
    monthPicker.max = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
    monthPicker.addEventListener('change', () => {
      if (monthPicker.value) onChange(monthPicker.value);
    });
  }

  async function renderStatsCards(year, month) {
    try {
      const data = await apiFetch(apiBase + '/stats?year=' + year + '&month=' + month);
      const totalBudget = Number(getTotalBudget()) || 0;
      const percentage = totalBudget > 0 ? Math.round((data.totalSpent / totalBudget) * 100) : 0;
      const width = Math.max(0, Math.min(100, percentage));
      const barClass = percentage > 100 ? 'bg-danger' : percentage > 75 ? 'bg-warning' : 'bg-success';
      const deltaAmount = data.vsLastMonth.amount;
      const deltaClass = deltaAmount > 0 ? 'is-worse' : deltaAmount < 0 ? 'is-better' : 'is-neutral';
      const deltaIcon = deltaAmount > 0 ? 'bi-arrow-up-right' : deltaAmount < 0 ? 'bi-arrow-down-right' : 'bi-dash';
      const percent = data.vsLastMonth.percent;
      const percentText = (percent >= 0 ? '+' : '') + percent + '%';
      const budgetMarkup = totalBudget > 0
        ? h(
            '<p class="metric-label">Monthly budget</p>',
            '<div class="budget-meter-head"><span>Used</span><strong>', String(percentage), '%</strong></div>',
            '<div class="progress" style="height: 12px;">',
            '<div class="progress-bar ', barClass, '" role="progressbar" style="width: ', String(width), '%;" aria-label="Monthly budget used" aria-valuenow="', String(width), '" aria-valuemin="0" aria-valuemax="100">', String(percentage), '%</div>',
            '</div>',
            '<p class="overview-note">', formatVnd(totalBudget), ' total budget</p>'
          )
        : '<p class="metric-label">Monthly budget</p><p class="overview-note">No monthly budget set. Add one from Settings.</p>';

      statsCards.innerHTML = [
        '<div class="overview-panel summary-panel">',
        '<div class="overview-main">',
        '<p class="metric-label">Total spent</p>',
        '<div class="hero-figure">', formatVnd(data.totalSpent), '</div>',
        '<div class="delta-chip ', deltaClass, '"><i class="bi ', deltaIcon, '" aria-hidden="true"></i><span>',
        formatVnd(Math.abs(deltaAmount)), ' (', percentText, ') vs last month</span></div>',
        '</div>',
        '<div class="summary-panel-budget">', budgetMarkup, '</div>',
        '</div>',
        '<div class="metric-strip" aria-label="Monthly details">',
        '<div class="metric-item"><span class="metric-label">Average per day</span><strong class="metric-value">', formatVnd(data.avgDaily), '</strong></div>',
        '<div class="metric-item"><span class="metric-label">Transactions</span><strong class="metric-value">', String(data.transactionCount), '</strong></div>',
        '<div class="metric-item"><span class="metric-label">Largest category</span><strong class="metric-value">',
        data.biggestCategory ? escapeHtml(data.biggestCategory.name) : 'None',
        data.biggestCategory ? '<span class="section-note"> ' + formatVnd(data.biggestCategory.amount) + '</span>' : '',
        '</strong></div>',
        '</div>',
      ].join('');
    } catch (err) {
      statsCards.innerHTML = '<div class="alert alert-warning">Could not load monthly totals: ' + escapeHtml(err.message) + '</div>';
    }
  }

  async function renderDoughnutChart(year, month) {
    try {
      const data = await apiFetch(apiBase + '/categories?year=' + year + '&month=' + month);
      const container = doughnutCanvas.closest('.chart-container');
      if (data.length === 0) {
        if (container) container.hidden = true;
        if (categoryTableSection) categoryTableSection.classList.add('d-none');
        return [];
      }
      if (container) container.hidden = false;

      const colors = categoryColorMap();
      const labels = data.map(item => item.category);
      const values = data.map(item => item.spend_vnd);
      const palette = data.map((item, index) => resolveCategoryColor(item.category, index, colors));
      const chart = new Chart(doughnutCanvas, {
        type: 'doughnut',
        data: {
          labels,
          datasets: [{
            data: values,
            backgroundColor: palette,
            borderColor: surfaceColor(),
            borderWidth: 2,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '68%',
          animation: getChartAnimationConfig(),
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: function (context) {
                  const total = context.dataset.data.reduce((sum, value) => sum + value, 0);
                  const share = total > 0 ? ((context.parsed / total) * 100).toFixed(1) : '0.0';
                  return context.label + ': ' + formatVnd(context.parsed) + ' (' + share + '%)';
                },
              },
            },
          },
        },
      });
      registerChart(chart);

      const total = values.reduce((sum, value) => sum + value, 0);
      const top = data[0];
      const topShare = total > 0 ? ((top.spend_vnd / total) * 100).toFixed(1) : '0.0';
      enhanceChartAccessibility(chart, doughnutCanvas, {
        summary: top.category + ' led spending at ' + formatVnd(top.spend_vnd) + ', or ' + topShare + '% of the month.',
        columns: ['Category', 'Spent', 'Share'],
        rows: data.map(item => [item.category, formatVnd(item.spend_vnd), item.percentOfTotal.toFixed(1) + '%']),
      });
      return data;
    } catch (err) {
      console.error('Error rendering doughnut chart:', err);
      return [];
    }
  }

  function renderCategoryTable(data) {
    if (!categoryTableSection || !categoryTableBody) return;
    if (!data || data.length === 0) {
      categoryTableSection.classList.add('d-none');
      return;
    }
    categoryTableSection.classList.remove('d-none');
    const colors = categoryColorMap();
    categoryTableBody.innerHTML = data.map((category, index) => {
      const delta = category.vsLastMonth;
      const deltaClass = delta > 0 ? 'text-danger' : delta < 0 ? 'text-success' : '';
      const sign = delta > 0 ? '+' : '';
      const color = resolveCategoryColor(category.category, index, colors);
      return h(
        '<tr>',
        '<td data-label="Category"><span class="category-label"><span class="category-dot" style="background-color:', color, '"></span>', escapeHtml(category.category), '</span></td>',
        '<td data-label="Spend" class="text-end amount-cell">', formatVnd(category.spend_vnd), '</td>',
        '<td data-label="Share" class="text-end">', category.percentOfTotal.toFixed(1), '%</td>',
        '<td data-label="vs last month" class="text-end ', deltaClass, '">', sign, formatVnd(delta), '</td>',
        '</tr>'
      );
    }).join('');
  }

  async function renderTotalLineChart(year, month) {
    const months = previousMonths(year, month, 6);
    const totals = await Promise.all(
      months.map(yearMonth => {
        const parts = yearMonth.split('-');
        return apiFetch(apiBase + '?year=' + parts[0] + '&month=' + parts[1])
          .then(data => data.reduce((sum, category) => sum + category.spend_vnd, 0))
          .catch(() => 0);
      })
    );
    const labels = months.map(formatMonthShort);
    const chart = new Chart(totalCanvas, {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: 'Total spending',
          data: totals,
          borderColor: SERIES_COLORS.teal,
          backgroundColor: 'rgba(22, 129, 122, 0.12)',
          borderWidth: 2.5,
          pointRadius: 3,
          pointBackgroundColor: SERIES_COLORS.teal,
          fill: true,
          tension: 0.35,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: getChartAnimationConfig(),
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: function (context) {
                return 'Total: ' + formatVnd(context.parsed.y);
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
    registerChart(chart);

    const maxTotal = Math.max(...totals);
    const maxIndex = totals.indexOf(maxTotal);
    const minTotal = Math.min(...totals);
    const minIndex = totals.indexOf(minTotal);
    enhanceChartAccessibility(chart, totalCanvas, {
      summary: totals.length > 0
        ? 'Six-month spending ranged from ' + formatVnd(minTotal) + ' in ' + labels[minIndex]
          + ' to ' + formatVnd(maxTotal) + ' in ' + labels[maxIndex] + '.'
        : 'No spending is available for the last six months.',
      columns: ['Month', 'Total spending'],
      rows: months.map((yearMonth, index) => [formatMonthShort(yearMonth), formatVnd(totals[index])]),
    });
  }

  async function renderCategoryLineCharts(year, month, categories) {
    if (!categoryChartsDiv) return;
    categoryChartsDiv.innerHTML = '';
    const topCategories = (categories || []).slice(0, 4).map(item => item.category);
    if (topCategories.length === 0) {
      categoryChartsDiv.innerHTML = '<div class="empty-state"><p>No category history is available for this month.</p></div>';
      return;
    }

    const months = previousMonths(year, month, 6);
    const monthData = await Promise.all(
      months.map(yearMonth => {
        const parts = yearMonth.split('-');
        return apiFetch(apiBase + '?year=' + parts[0] + '&month=' + parts[1]).catch(() => []);
      })
    );
    const labels = months.map(formatMonthShort);
    const colors = categoryColorMap();

    topCategories.forEach((category, categoryIndex) => {
      const values = monthData.map(rows => {
        const row = rows.find(item => item.category === category);
        return row ? row.spend_vnd : 0;
      });
      const color = resolveCategoryColor(category, categoryIndex, colors);
      const canvasId = 'category-history-' + categoryIndex;
      const block = document.createElement('article');
      block.className = 'detail-block category-chart-block';
      block.innerHTML = h(
        '<h4>', escapeHtml(category), '</h4>',
        '<div class="chart-container"><canvas id="', canvasId, '"></canvas></div>',
        '<p class="chart-summary" data-chart-summary="', canvasId, '"></p>',
        '<details class="chart-data"><summary>View chart data</summary><div class="chart-data-body" data-chart-data="', canvasId, '"></div></details>'
      );
      categoryChartsDiv.appendChild(block);
      const canvas = block.querySelector('canvas');
      const chart = new Chart(canvas, {
        type: 'line',
        data: {
          labels,
          datasets: [{
            label: category + ' spending',
            data: values,
            borderColor: color,
            backgroundColor: color,
            borderWidth: 2.5,
            pointRadius: 2.5,
            fill: false,
            tension: 0.3,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: getChartAnimationConfig(),
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: function (context) {
                  return formatVnd(context.parsed.y);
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
      registerChart(chart);
      const peak = Math.max(...values);
      const peakMonth = labels[values.indexOf(peak)] || labels[0];
      enhanceChartAccessibility(chart, canvas, {
        summary: category + ' spending over six months peaked at ' + formatVnd(peak) + ' in ' + peakMonth + '.',
        columns: ['Month', 'Spent'],
        rows: months.map((yearMonth, index) => [formatMonthShort(yearMonth), formatVnd(values[index])]),
      });
    });
  }

  async function renderComparisonChart(year, month) {
    try {
      const data = await apiFetch(apiBase + '/comparison?year=' + year + '&month=' + month);
      const container = comparisonCanvas.closest('.chart-container');
      if (!data || data.length === 0) {
        if (container) container.hidden = true;
        if (comparisonEmpty) comparisonEmpty.hidden = false;
        return;
      }
      if (container) container.hidden = false;
      if (comparisonEmpty) comparisonEmpty.hidden = true;

      const sorted = [...data].sort((a, b) => Math.max(b.current, b.previous) - Math.max(a.current, a.previous));
      const top = sorted.slice(0, 8);
      const labels = top.map(item => item.category);
      const currentData = top.map(item => item.current);
      const previousData = top.map(item => item.previous);
      const chart = new Chart(comparisonCanvas, {
        type: 'bar',
        data: {
          labels,
          datasets: [
            {
              label: 'Selected month',
              data: currentData,
              backgroundColor: 'rgba(46, 109, 180, 0.74)',
              borderColor: SERIES_COLORS.blue,
              borderWidth: 1,
              borderRadius: 5,
            },
            {
              label: 'Previous month',
              data: previousData,
              backgroundColor: 'rgba(166, 106, 30, 0.62)',
              borderColor: SERIES_COLORS.ochre,
              borderWidth: 1,
              borderRadius: 5,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: getChartAnimationConfig(),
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
      registerChart(chart);

      const changes = top.map((item, index) => ({ ...item, delta: currentData[index] - previousData[index] }));
      const largestRise = [...changes].sort((a, b) => b.delta - a.delta)[0];
      const largestFall = [...changes].sort((a, b) => a.delta - b.delta)[0];
      let comparisonSummary = 'Category spending compared with the previous month.';
      if (largestRise && largestRise.delta > 0) {
        comparisonSummary += ' ' + largestRise.category + ' increased the most by ' + formatVnd(largestRise.delta) + '.';
      }
      if (largestFall && largestFall.delta < 0) {
        comparisonSummary += ' ' + largestFall.category + ' decreased the most by ' + formatVnd(Math.abs(largestFall.delta)) + '.';
      }
      enhanceChartAccessibility(chart, comparisonCanvas, {
        summary: comparisonSummary,
        columns: ['Category', 'Selected month', 'Previous month'],
        rows: top.map((item, index) => [item.category, formatVnd(currentData[index]), formatVnd(previousData[index])]),
      });
    } catch (err) {
      console.error('Error rendering comparison chart:', err);
      if (comparisonEmpty) comparisonEmpty.hidden = false;
    }
  }

  async function renderTopTransactions(year, month) {
    if (!topTransactionsSection || !topTransactionsBody) return;
    try {
      const data = await apiFetch(apiBase + '/top-transactions?year=' + year + '&month=' + month + '&limit=10');
      if (!data || data.length === 0) {
        topTransactionsSection.classList.add('d-none');
        return;
      }
      topTransactionsSection.classList.remove('d-none');
      const colors = categoryColorMap();
      topTransactionsBody.innerHTML = data.map((transaction, index) => {
        const color = resolveCategoryColor(transaction.category, index, colors);
        return h(
          '<tr>',
          '<td data-label="Date">', escapeHtml(formatLedgerDate(transaction.date)), '</td>',
          '<td data-label="Description">', escapeHtml(transaction.description), '</td>',
          '<td data-label="Category"><span class="category-label"><span class="category-dot" style="background-color:', color, '"></span>', escapeHtml(transaction.category), '</span></td>',
          '<td data-label="Amount" class="text-end amount-cell fw-semibold">', formatVnd(transaction.amount), '</td>',
          '</tr>'
        );
      }).join('');
    } catch (err) {
      console.error('Error rendering top transactions:', err);
    }
  }

  async function renderYtd(year) {
    if (!ytdSection || !ytdMonthlyCanvas || !ytdCategoryCanvas) return;
    try {
      const data = await apiFetch(apiBase + '/ytd?year=' + year);
      if (!data || data.totalSpent === 0) {
        ytdSection.classList.add('d-none');
        return;
      }
      ytdSection.classList.remove('d-none');

      const monthlyLabels = data.monthlyBreakdown.map(item => {
        const parts = item.year_month.split('-');
        const date = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
        return date.toLocaleDateString('en-US', { month: 'short' });
      });
      const monthlyValues = data.monthlyBreakdown.map(item => item.total);
      const monthlyChart = new Chart(ytdMonthlyCanvas, {
        type: 'bar',
        data: {
          labels: monthlyLabels,
          datasets: [{
            label: 'Monthly spending',
            data: monthlyValues,
            backgroundColor: 'rgba(22, 129, 122, 0.72)',
            borderColor: SERIES_COLORS.teal,
            borderWidth: 1,
            borderRadius: 5,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: getChartAnimationConfig(),
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: function (context) {
                  return formatVnd(context.parsed.y);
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
      registerChart(monthlyChart);
      const ytdPeak = Math.max(...monthlyValues);
      const peakMonth = monthlyLabels[monthlyValues.indexOf(ytdPeak)];
      enhanceChartAccessibility(monthlyChart, ytdMonthlyCanvas, {
        summary: 'Year-to-date spending reached ' + formatVnd(data.totalSpent) + ', with the highest month in ' + peakMonth + ' at ' + formatVnd(ytdPeak) + '.',
        columns: ['Month', 'Spending'],
        rows: data.monthlyBreakdown.map(item => [formatMonthShort(item.year_month), formatVnd(item.total)]),
      });

      const colors = categoryColorMap();
      const catLabels = data.categoryBreakdown.map(item => item.category);
      const catValues = data.categoryBreakdown.map(item => item.total);
      const catColors = catLabels.map((category, index) => resolveCategoryColor(category, index, colors));
      const categoryChart = new Chart(ytdCategoryCanvas, {
        type: 'doughnut',
        data: {
          labels: catLabels,
          datasets: [{
            data: catValues,
            backgroundColor: catColors,
            borderColor: surfaceColor(),
            borderWidth: 2,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '66%',
          animation: getChartAnimationConfig(),
          plugins: {
            legend: {
              position: 'bottom',
              labels: { boxWidth: 10, padding: 8, font: { size: 10 }, usePointStyle: true },
            },
            tooltip: {
              callbacks: {
                label: function (context) {
                  const total = context.dataset.data.reduce((sum, value) => sum + value, 0);
                  const share = total > 0 ? ((context.parsed / total) * 100).toFixed(1) : '0.0';
                  return context.label + ': ' + formatVnd(context.parsed) + ' (' + share + '%)';
                },
              },
            },
          },
        },
      });
      registerChart(categoryChart);
      enhanceChartAccessibility(categoryChart, ytdCategoryCanvas, {
        summary: 'Year-to-date spending by category. ' + (catLabels[0] || 'No category') + ' is the largest at ' + formatVnd(catValues[0] || 0) + '.',
        columns: ['Category', 'Spent'],
        rows: catLabels.map((label, index) => [label, formatVnd(catValues[index])]),
      });
    } catch (err) {
      console.error('Error rendering year-to-date charts:', err);
    }
  }

  async function renderDetails(year, month, categories) {
    if (state.detailsBusy) return;
    state.detailsBusy = true;
    try {
      await Promise.all([
        renderCategoryLineCharts(year, month, categories),
        renderYtd(year),
      ]);
      state.detailsRendered = true;
    } finally {
      state.detailsBusy = false;
    }
  }

  async function fetchAndRender(yearMonth) {
    try {
      showLoading();
      destroyCharts();
      state.detailsRendered = false;
      const parts = yearMonth.split('-');
      state.year = parts[0];
      state.month = parts[1];

      await renderStatsCards(state.year, state.month);
      state.categories = await renderDoughnutChart(state.year, state.month);
      renderCategoryTable(state.categories);

      await Promise.all([
        renderTotalLineChart(state.year, state.month),
        renderComparisonChart(state.year, state.month),
        renderTopTransactions(state.year, state.month),
      ]);

      if (detailsPanel && detailsPanel.open) {
        await renderDetails(state.year, state.month, state.categories);
      }
      hideLoading();
    } catch (err) {
      console.error('Error fetching summary:', err);
      showError(err.message);
    }
  }

  if (detailsPanel) {
    detailsPanel.addEventListener('toggle', () => {
      if (!detailsPanel.open || state.detailsRendered || state.detailsBusy || !state.year) return;
      renderDetails(state.year, state.month, state.categories).catch(err => console.error('Error rendering details:', err));
    });
  }

  async function init() {
    const defaultMonth = getDefaultMonth();
    if (monthPicker) monthPicker.value = defaultMonth.yearMonth;
    setupMonthPicker(value => {
      fetchAndRender(value);
    });
    await fetchAndRender(defaultMonth.yearMonth);
  }

  window.addEventListener('theme-changed', function () {
    charts.forEach(chart => applyThemeToChart(chart));
  });

  return { init, fetchAndRender };
}
