import { keepFailedReceipt } from './failed-receipts.js';
import {
  getCategories, getCategoryOrder, getCategoryColors,
  getBudgets, getTotalBudget, getStartOfMonthCategories,
  populateCategorySelect, initSettings, openSettingsModal, toggleTheme,
} from './settings.js';
import { applyThemeToChart } from './chartTheme.js';
import { getChartAnimationConfig } from './chartTheme.js';
import { enhanceChartAccessibility } from './chartA11y.js';
import { escapeHtml, safeColor } from './escapeHtml.js';
import { formatVnd, formatLedgerDate } from './formatters.js';
import { SERIES_COLORS } from './palette.js';

const apiUrl = '/api/expense';
const ALLOWED_RECEIPT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_RECEIPT_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_STORED_RECEIPT_BYTES = 1_850_000;
const MAX_RECEIPT_IMAGES = 12;
const RECEIPT_SCAN_CONCURRENCY = 2;
let monthlyBudgetFn = () => getBudgets();
let totalBudgetFn = () => getTotalBudget();
let categoryConfigFn = () => {
  const colors = getCategoryColors();
  const config = {};
  for (const [cat, color] of Object.entries(colors)) {
    config[cat] = { color };
  }
  return config;
};
let categoryOrderFn = () => getCategoryOrder();
let startOfMonthCategoriesFn = () => getStartOfMonthCategories();

export function createExpenseTrackerApp(domElements) {
    // Moved inside to ensure correct scope
    function formatNumber(value) {
        const isNegative = value.startsWith('-');
        const digits = value.replace(/\D/g, '');
        const formattedDigits = digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
        if (isNegative) {
            return digits ? `-${formattedDigits}` : '-';
        }
        return formattedDigits;
    }

    // Moved inside to ensure correct scope
    function getProgressBarColor(percentage) {
        if (percentage > 100) return 'bg-danger';
        if (percentage > 75) return 'bg-warning';
        return 'bg-success';
    }

    const {
        expenseForm, expenseList, dateInput, amountInput, descriptionInput, categoryInput,
        addExpenseBtn, monthPicker, categoryFilter, totalSummaryDiv, dailySpendingSummaryDiv,
        startOfMonthSummaryDiv, budgetedSummaryDiv, otherSpendingSummaryDiv, chartCanvas, burndownCanvas,
        deleteConfirmModal, deleteModalBody, confirmDeleteBtn, deleteAmountInput, deleteWarning,
        modifyExpenseModal, modifyExpenseForm, modifyExpenseIdInput, modifyDateInput,
        modifyAmountInput, modifyDescriptionInput, modifyCategoryInput, confirmModifyBtn,
        receiptFileInput, receiptCameraInput, chooseReceiptBtn, captureReceiptBtn,
        receiptScanBtn, receiptScanStatus, receiptScanResults,
        receiptImageModal, receiptImagePreview
    } = domElements;

    let expenseChart = null;
    let burndownChart = null;
    let allExpensesForMonth = [];
    let receiptScanItems = [];
    let nextReceiptScanItemId = 1;

    const today = new Date();
    const todayString = today.toISOString().split('T')[0];
    dateInput.value = todayString;
    monthPicker.value = today.toISOString().slice(0, 7);

    amountInput.addEventListener('input', (e) => {
        // Removed cursor position logic for testing in JSDOM
        const formattedValue = formatNumber(e.target.value);
        e.target.value = formattedValue;
    });

    function checkFormValidity() {
        const amountValue = amountInput.value.replace(/\./g, '');
        const isAmountValid = amountValue !== '' && amountValue !== '-';
        const otherFields = [dateInput, descriptionInput, categoryInput];
        const allFieldsFilled = otherFields.every(field => field.value.trim() !== '') && isAmountValid;
        addExpenseBtn.disabled = !allFieldsFilled;
    }

    function validateAndHighlight() {
        const otherFields = [dateInput, descriptionInput, categoryInput];
        let allValid = true;

        otherFields.forEach(field => {
            if (!field.value.trim()) {
                allValid = false;
                field.classList.add('is-invalid');
            } else {
                field.classList.remove('is-invalid');
            }
        });

        const amountValue = amountInput.value.replace(/\./g, '');
        if (amountValue === '' || amountValue === '-') {
            allValid = false;
            amountInput.classList.add('is-invalid');
        } else {
            amountInput.classList.remove('is-invalid');
        }

        return allValid;
    }

    function setReceiptStatus(message, variant = 'secondary') {
        receiptScanStatus.textContent = message;
        receiptScanStatus.className = `form-text mt-2 text-${variant}`;
    }

    function syncReceiptButton() {
        const queuedCount = receiptScanItems.filter(item => item.status === 'queued').length;
        const processingCount = receiptScanItems.filter(item => item.status === 'processing').length;
        receiptScanBtn.disabled = queuedCount === 0 || processingCount > 0;
        if (processingCount > 0) {
            receiptScanBtn.textContent = 'Scanning...';
        } else if (queuedCount > 0) {
            receiptScanBtn.textContent = `Scan & add ${queuedCount} image${queuedCount === 1 ? '' : 's'}`;
        } else {
            receiptScanBtn.textContent = 'Scan & add';
        }
    }

    function refreshReceiptSummary() {
        const queuedCount = receiptScanItems.filter(item => item.status === 'queued').length;
        const processingCount = receiptScanItems.filter(item => item.status === 'processing').length;
        const completedItems = receiptScanItems.filter(item => ['done', 'partial'].includes(item.status));
        const failedCount = receiptScanItems.filter(item => item.status === 'error').length;
        const addedCount = completedItems.reduce((total, item) => total + item.addedItems.length, 0);

        if (processingCount > 0 || queuedCount > 0) {
            const parts = [];
            if (processingCount > 0) {
                parts.push(`${processingCount} image${processingCount === 1 ? '' : 's'} processing in the background`);
            }
            if (queuedCount > 0) {
                parts.push(`${queuedCount} image${queuedCount === 1 ? '' : 's'} waiting`);
            }
            setReceiptStatus(`${parts.join('. ')}. You can keep using this page or add more photos.`);
            return;
        }

        if (completedItems.length > 0 || failedCount > 0) {
            const addedText = `${addedCount} expense${addedCount === 1 ? '' : 's'} added automatically`;
            if (failedCount > 0) {
                setReceiptStatus(
                    `${addedText}. ${failedCount} image${failedCount === 1 ? '' : 's'} could not be read.`,
                    addedCount > 0 ? 'warning' : 'danger',
                );
            } else {
                setReceiptStatus(`${addedText}. Edit any result in the expense list if needed.`, 'success');
            }
        }
    }

    function createReceiptResultRow(scanItem) {
        const row = document.createElement('div');
        row.className = 'list-group-item';

        const header = document.createElement('div');
        header.className = 'd-flex justify-content-between align-items-start gap-3';

        const name = document.createElement('span');
        name.className = 'fw-semibold text-break';
        name.textContent = scanItem.file.name;

        const badge = document.createElement('span');
        badge.className = 'badge text-bg-secondary text-nowrap';
        header.append(name, badge);
        row.appendChild(header);

        if (scanItem.status === 'queued') {
            badge.textContent = 'Ready';
            const removeButton = document.createElement('button');
            removeButton.type = 'button';
            removeButton.className = 'btn btn-link btn-sm px-0 mt-1';
            removeButton.textContent = 'Remove';
            removeButton.addEventListener('click', () => {
                receiptScanItems = receiptScanItems.filter(item => item.id !== scanItem.id);
                renderReceiptScanItems();
                refreshReceiptSummary();
            });
            row.appendChild(removeButton);
            return row;
        }

        if (scanItem.status === 'processing') {
            badge.textContent = 'Processing';
            badge.className = 'badge text-bg-primary text-nowrap';
            const progress = document.createElement('div');
            progress.className = 'small text-secondary mt-1';
            progress.textContent = 'Reading the image in the background...';
            row.appendChild(progress);
            return row;
        }

        if (scanItem.status === 'done') {
            badge.textContent = scanItem.addedItems.length > 0 ? 'Added' : 'No expenses';
            badge.className = scanItem.addedItems.length > 0
                ? 'badge text-bg-success text-nowrap'
                : 'badge text-bg-warning text-nowrap';
        } else if (scanItem.status === 'partial') {
            badge.textContent = 'Partially added';
            badge.className = 'badge text-bg-warning text-nowrap';
        } else {
            badge.textContent = 'Failed';
            badge.className = 'badge text-bg-danger text-nowrap';
        }

        if (scanItem.addedItems.length > 0) {
            const list = document.createElement('div');
            list.className = 'small mt-2';
            scanItem.addedItems.forEach((item) => {
                const line = document.createElement('div');
                line.className = 'd-flex justify-content-between gap-3';
                const description = document.createElement('span');
                description.className = 'text-break';
                description.textContent = item.description;
                const amount = document.createElement('span');
                amount.className = 'fw-semibold text-nowrap';
                amount.textContent = new Intl.NumberFormat('vi-VN', {
                    style: 'currency',
                    currency: 'VND',
                }).format(item.amount);
                line.append(description, amount);
                list.appendChild(line);
            });
            row.appendChild(list);
        }

        if (scanItem.status === 'error' || scanItem.status === 'partial') {
            const error = document.createElement('div');
            error.className = 'small text-danger mt-1';
            error.textContent = scanItem.error;
            row.appendChild(error);
        } else if (scanItem.status === 'done' && scanItem.addedItems.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'small text-secondary mt-1';
            empty.textContent = 'No readable expenses were found in this image.';
            row.appendChild(empty);
        }

        return row;
    }

    function renderReceiptScanItems() {
        receiptScanResults.replaceChildren();
        if (receiptScanItems.length === 0) return;

        const title = document.createElement('div');
        title.className = 'fw-semibold mb-2';
        title.textContent = `${receiptScanItems.length} receipt image${receiptScanItems.length === 1 ? '' : 's'}`;

        const list = document.createElement('div');
        list.className = 'list-group';
        receiptScanItems.forEach((scanItem) => {
            list.appendChild(createReceiptResultRow(scanItem));
        });

        receiptScanResults.append(title, list);
    }

    function selectReceiptFiles(files, sourceInput) {
        const incomingFiles = Array.from(files || []);
        if (incomingFiles.length === 0) return;

        const validFiles = [];
        let invalidMessage = '';
        for (const file of incomingFiles) {
            if (!ALLOWED_RECEIPT_TYPES.has(file.type)) {
                invalidMessage = `${file.name || 'One image'} is not a JPEG, PNG, or WebP image.`;
                continue;
            }
            if (file.size > MAX_RECEIPT_IMAGE_BYTES) {
                invalidMessage = `${file.name || 'One image'} is larger than 8 MB.`;
                continue;
            }
            const activeCount = receiptScanItems.filter(item =>
                ['queued', 'processing'].includes(item.status)
            ).length;
            if (activeCount + validFiles.length >= MAX_RECEIPT_IMAGES) {
                invalidMessage = `You can scan up to ${MAX_RECEIPT_IMAGES} images at a time.`;
                break;
            }
            const duplicate = receiptScanItems
                .filter(item => ['queued', 'processing'].includes(item.status))
                .concat(validFiles)
                .some(item =>
                    item.file.name === file.name
                    && item.file.size === file.size
                    && item.file.lastModified === file.lastModified
                );
            if (duplicate) continue;
            validFiles.push({
                id: nextReceiptScanItemId++,
                file,
                status: 'queued',
                addedItems: [],
                error: '',
            });
        }

        receiptScanItems.push(...validFiles);
        if (sourceInput) sourceInput.value = '';

        renderReceiptScanItems();
        syncReceiptButton();

        if (validFiles.length > 0) {
            const addedText = validFiles.length === 1
                ? `${validFiles[0].file.name} ready to scan`
                : `${validFiles.length} images ready to scan`;
            if (receiptScanItems.some(item => item.status === 'processing')) {
                refreshReceiptSummary();
                if (invalidMessage) setReceiptStatus(invalidMessage, 'warning');
            } else {
                setReceiptStatus(
                    invalidMessage ? `${addedText}. ${invalidMessage}` : `${addedText}.`,
                    invalidMessage ? 'warning' : 'secondary',
                );
            }
        } else if (invalidMessage) {
            setReceiptStatus(invalidMessage, 'danger');
        }
    }

    function canvasToBlob(canvas, type, quality) {
        return new Promise((resolve) => {
            canvas.toBlob(resolve, type, quality);
        });
    }

    async function loadReceiptImage(file) {
        if (typeof window.createImageBitmap === 'function') {
            return { image: await window.createImageBitmap(file), release: () => {} };
        }

        const objectUrl = URL.createObjectURL(file);
        return new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve({
                image,
                release: () => URL.revokeObjectURL(objectUrl),
            });
            image.onerror = () => {
                URL.revokeObjectURL(objectUrl);
                reject(new Error('Could not read the receipt image.'));
            };
            image.src = objectUrl;
        });
    }

    async function prepareReceiptFile(file) {
        if (file.size <= MAX_STORED_RECEIPT_BYTES) return file;

        let loadedImage;
        try {
            loadedImage = await loadReceiptImage(file);
            const { image } = loadedImage;
            const maxDimension = Math.max(image.width, image.height);
            let scale = Math.min(1, 2200 / maxDimension);
            const canvas = document.createElement('canvas');
            const context = canvas.getContext('2d');
            if (!context || typeof canvas.toBlob !== 'function') {
                throw new Error('This browser cannot compress receipt images.');
            }

            for (let attempt = 0; attempt < 5; attempt++) {
                canvas.width = Math.max(1, Math.round(image.width * scale));
                canvas.height = Math.max(1, Math.round(image.height * scale));
                context.fillStyle = '#ffffff';
                context.fillRect(0, 0, canvas.width, canvas.height);
                context.drawImage(image, 0, 0, canvas.width, canvas.height);

                for (const quality of [0.86, 0.72, 0.58]) {
                    const blob = await canvasToBlob(canvas, 'image/jpeg', quality);
                    if (blob && blob.size <= MAX_STORED_RECEIPT_BYTES) {
                        const baseName = file.name.replace(/\.[^.]+$/, '') || 'receipt';
                        return new File([blob], `${baseName}.jpg`, {
                            type: 'image/jpeg',
                            lastModified: file.lastModified,
                        });
                    }
                }
                scale *= 0.78;
            }
        } finally {
            if (loadedImage) {
                if (typeof loadedImage.image.close === 'function') loadedImage.image.close();
                loadedImage.release();
            }
        }

        throw new Error('The receipt image is too large to store. Try a smaller image.');
    }

    async function processReceiptScanItem(scanItem) {
        const startedAt = Date.now();
        const requestId = crypto.randomUUID();
        let stage = 'preparation';
        let serverRejected = false;
        let serverResultValid = false;
        try {
            const preparedFile = await prepareReceiptFile(scanItem.file);
            scanItem.archiveFile = preparedFile;
            const formData = new FormData();
            formData.append('image', preparedFile);
            formData.append('categories', JSON.stringify(getCategories()));

            stage = 'upload';
            const response = await fetch('/api/expenses/extract?save=true', {
                method: 'POST',
                headers: { 'X-Receipt-Request-Id': requestId },
                body: formData,
            });
            stage = 'response';
            serverRejected = !response.ok;
            const responseText = await response.text();
            if (!response.ok) {
                throw new Error(responseText || `Receipt extraction failed (${response.status}).`);
            }

            let receipt;
            try {
                receipt = JSON.parse(responseText);
            } catch {
                throw new Error('The receipt service returned an invalid response.');
            }
            if (!Array.isArray(receipt.items)) {
                throw new Error('The receipt service returned an invalid response.');
            }

            serverResultValid = true;
            if (receipt.items.length === 0) throw new Error('No expenses could be read. View the saved image and enter them manually.');
            scanItem.addedItems = receipt.items;
            scanItem.status = 'done';
        } catch (error) {
            // Server failures already have a terminal event. Browser failures are a
            // separate source and must never be added to the server failure rate.
            if (!serverRejected && !serverResultValid) {
                try {
                    void fetch('/api/expenses/scan-events', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        keepalive: true,
                        body: JSON.stringify({
                            requestId, stage,
                            durationMs: Math.min(86_400_000, Math.max(0, Date.now() - startedAt)),
                            imageBytes: scanItem.file.size,
                            imageType: scanItem.file.type,
                        }),
                    }).catch(() => {});
                } catch { /* Telemetry must not interrupt the scan queue. */ }
            }
            console.error('Error extracting receipt:', error);
            scanItem.status = 'error';
            scanItem.error = error.message || 'Could not read this receipt.';
            try {
                await keepFailedReceipt(scanItem);
            } catch (storageError) {
                scanItem.error += ' Could not save this image on the device. Keep the original photo.';
                console.error(storageError);
            }
        } finally {
            renderReceiptScanItems();
            syncReceiptButton();
            refreshReceiptSummary();
            if (scanItem.addedItems.length > 0) {
                await fetchExpensesForMonth();
            }
        }
    }

    async function extractReceipt() {
        const queuedItems = receiptScanItems.filter(item => item.status === 'queued');
        if (queuedItems.length === 0) return;

        queuedItems.forEach((item) => {
            item.status = 'processing';
            item.error = '';
            item.addedItems = [];
        });
        renderReceiptScanItems();
        syncReceiptButton();
        refreshReceiptSummary();

        let nextIndex = 0;
        const worker = async () => {
            while (nextIndex < queuedItems.length) {
                const scanItem = queuedItems[nextIndex++];
                await processReceiptScanItem(scanItem);
            }
        };

        const workerCount = Math.min(RECEIPT_SCAN_CONCURRENCY, queuedItems.length);
        await Promise.all(Array.from({ length: workerCount }, () => worker()));
        refreshReceiptSummary();
        if (receiptScanItems.some(item => item.addedItems.length > 0)) {
            await fetchExpensesForMonth();
        }
    }


    function renderChart(summary) {
        const chartLabels = [];
        const chartData = [];
        const chartColors = [];

        const budgetedCategories = categoryOrderFn().filter(category => (monthlyBudgetFn()[category] || 0) > 0 && !startOfMonthCategoriesFn().includes(category));

        budgetedCategories.forEach(category => {
            if (summary[category] > 0) {
                chartLabels.push(category);
                chartData.push(summary[category]);
                chartColors.push(categoryConfigFn()[category]?.color || '#808080');
            }
        });

        if (expenseChart) {
            expenseChart.destroy();
        }

        expenseChart = new Chart(chartCanvas, {
            type: 'doughnut',
            data: {
                labels: chartLabels,
                datasets: [{
                    label: 'Spending by Category',
                    data: chartData,
                    backgroundColor: chartColors,
                    borderColor: '#FFFFFF',
                    borderWidth: 2,
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                cutout: '62%',
                animation: getChartAnimationConfig(),
                plugins: {
                    legend: {
                        position: 'bottom',
                        labels: { boxWidth: 12, padding: 12, usePointStyle: true },
                    },
                    tooltip: {
                        callbacks: {
                            label: function (context) {
                                return context.label + ': ' + formatVnd(context.parsed);
                            },
                        },
                    },
                }
            }
        });
        applyThemeToChart(expenseChart);

        const ranked = chartLabels
            .map((label, index) => ({ label, value: chartData[index] }))
            .sort((a, b) => b.value - a.value);
        const summaryText = ranked.length > 0
            ? 'Budgeted spending distribution: ' + ranked.map(item => item.label + ' ' + formatVnd(item.value)).join(', ') + '.'
            : 'No budgeted spending is recorded for this month.';
        enhanceChartAccessibility(expenseChart, chartCanvas, {
            summary: summaryText,
            columns: ['Category', 'Spent'],
            rows: ranked.map(item => [item.label, formatVnd(item.value)]),
        });
    }
    function renderBurndownChart(data) {
        const [year, month] = monthPicker.value.split('-');
        const daysInMonth = new Date(year, month, 0).getDate();

        const dailySpendingCategories = categoryOrderFn().filter(category => (monthlyBudgetFn()[category] || 0) > 0 && !startOfMonthCategoriesFn().includes(category));
        const dailyBudget = dailySpendingCategories.reduce((sum, category) => sum + (monthlyBudgetFn()[category] || 0), 0);

        const dailyTotals = Array(daysInMonth).fill(0);
        data.forEach(expense => {
            const date = new Date(expense.date);
            const expMonth = String(date.getMonth() + 1).padStart(2, '0');
            const expYear = String(date.getFullYear());
            if (expYear === year && expMonth === month && dailySpendingCategories.includes(expense.category)) {
                dailyTotals[date.getDate() - 1] += expense.amount;
            }
        });

        const actual = [];
        const currentYear = String(today.getFullYear());
        const currentMonth = String(today.getMonth() + 1).padStart(2, '0');
        const currentDay = today.getDate();
        const isCurrentMonth = year === currentYear && month === currentMonth;
        let running = 0;
        for (let i = 0; i < daysInMonth; i++) {
            running += dailyTotals[i];
            if (isCurrentMonth && i >= currentDay) {
                actual.push(null);
            } else {
                actual.push(running);
            }
        }

        const expected = [];
        const dailyRate = dailyBudget / daysInMonth;
        for (let i = 0; i < daysInMonth; i++) {
            expected.push(dailyRate * (i + 1));
        }

        const labels = Array.from({ length: daysInMonth }, (_, i) => i + 1);

        if (burndownChart) {
            burndownChart.destroy();
        }

        burndownChart = new Chart(burndownCanvas, {
            type: 'line',
            data: {
                labels,
                datasets: [
                    {
                        label: 'Actual Spending',
                        data: actual,
                        borderColor: SERIES_COLORS.blue,
                        borderWidth: 2.5,
                        fill: false,
                        pointRadius: 0,
                        tension: 0
                    },
                    {
                        label: 'Expected Spending',
                        data: expected,
                        borderColor: SERIES_COLORS.ochre,
                        borderWidth: 2,
                        borderDash: [5, 5],
                        fill: false,
                        pointRadius: 0,
                        tension: 0
                    }
                ]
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
                }
            }
        });
        applyThemeToChart(burndownChart);

        const actualTotal = dailyTotals.reduce((sum, value) => sum + value, 0);
        const burndownRows = labels.map((day, index) => [
            'Day ' + day,
            actual[index] === null ? '—' : formatVnd(actual[index]),
            formatVnd(expected[index]),
        ]);
        enhanceChartAccessibility(burndownChart, burndownCanvas, {
            summary: 'Actual cumulative spending is ' + formatVnd(actualTotal)
                + ' against a daily budget of ' + formatVnd(dailyBudget)
                + '. The solid line shows actual spending and the dashed line shows expected pace.',
            columns: ['Day', 'Actual spending', 'Expected spending'],
            rows: burndownRows,
        });
    }

    function renderSummaries(data) {
        const summary = data.reduce((acc, expense) => {
            const category = expense.category;
            const amount = expense.amount;
            if (!acc[category]) acc[category] = 0;
            acc[category] += amount;
            return acc;
        }, {});

        renderChart(summary);
        renderBurndownChart(data);

        totalSummaryDiv.innerHTML = '';
        dailySpendingSummaryDiv.innerHTML = '';
        startOfMonthSummaryDiv.innerHTML = '';
        budgetedSummaryDiv.innerHTML = '';
        otherSpendingSummaryDiv.innerHTML = '';

        setTimeout(() => {
            const totalSpent = Object.values(summary).reduce((sum, total) => sum + total, 0);
            const totalBudget = totalBudgetFn();
            const totalPercentage = totalBudget > 0 ? Math.round((totalSpent / totalBudget) * 100) : 0;
            const totalProgressBarColor = getProgressBarColor(totalPercentage);
            const totalWidth = Math.max(0, Math.min(100, totalPercentage));

            totalSummaryDiv.innerHTML = [
                '<div class="overview-main">',
                '<p class="metric-label">Total spent</p>',
                '<div class="hero-figure">', formatVnd(totalSpent), '</div>',
                '<p class="overview-note">Monthly budget <strong>', formatVnd(totalBudget), '</strong></p>',
                '<div class="budget-meter">',
                '<div class="budget-meter-head"><span>Budget used</span><strong>', String(totalPercentage), '%</strong></div>',
                '<div class="progress" style="height: 12px;">',
                '<div class="progress-bar ', totalProgressBarColor, '" role="progressbar" style="width: ', String(totalWidth), '%;" aria-label="Monthly budget used" aria-valuenow="', String(totalWidth), '" aria-valuemin="0" aria-valuemax="100">', String(totalPercentage), '%</div>',
                '</div></div></div>',
            ].join('');

            const dailySpendingCategories = categoryOrderFn().filter(category => (monthlyBudgetFn()[category] || 0) > 0 && !startOfMonthCategoriesFn().includes(category));
            const dailySpent = dailySpendingCategories.reduce((sum, category) => sum + (summary[category] || 0), 0);
            const dailyBudget = dailySpendingCategories.reduce((sum, category) => sum + (monthlyBudgetFn()[category] || 0), 0);
            const dailyPercentage = dailyBudget > 0 ? Math.round((dailySpent / dailyBudget) * 100) : 0;
            const dailyProgressBarColor = getProgressBarColor(dailyPercentage);
            const dailyWidth = Math.max(0, Math.min(100, dailyPercentage));

            dailySpendingSummaryDiv.innerHTML = [
                '<div class="overview-main">',
                '<p class="metric-label">Daily spending</p>',
                '<div class="metric-value" style="font-size: 1.5rem;">', formatVnd(dailySpent), '</div>',
                '<p class="overview-note">Daily budget <strong>', formatVnd(dailyBudget), '</strong></p>',
                '<div class="budget-meter">',
                '<div class="budget-meter-head"><span>Used</span><strong>', String(dailyPercentage), '%</strong></div>',
                '<div class="progress" style="height: 10px;">',
                '<div class="progress-bar ', dailyProgressBarColor, '" role="progressbar" style="width: ', String(dailyWidth), '%;" aria-label="Daily budget used" aria-valuenow="', String(dailyWidth), '" aria-valuemin="0" aria-valuemax="100">', String(dailyPercentage), '%</div>',
                '</div>',
                '<p class="overview-note">Excludes start-of-month and unbudgeted categories.</p>',
                '</div></div>',
            ].join('');

            let startOfMonthHtml = '<div class="budget-list">';
            startOfMonthCategoriesFn().forEach(category => {
                const budget = monthlyBudgetFn()[category] || 0;
                const total = summary[category] || 0;
                const percentage = budget > 0 ? Math.round((total / budget) * 100) : 0;
                const progressBarColor = getProgressBarColor(percentage);
                const width = Math.max(0, Math.min(100, percentage));
                startOfMonthHtml += [
                    '<article class="budget-row">',
                    '<div class="budget-row-head"><span>', escapeHtml(category), '</span><strong>', formatVnd(total), '</strong></div>',
                    '<div class="budget-row-meta"><span>Budget ', formatVnd(budget), '</span><span>', String(percentage), '%</span></div>',
                    '<div class="progress" style="height: 8px;">',
                    '<div class="progress-bar ', progressBarColor, '" role="progressbar" style="width: ', String(width), '%;" aria-label="', escapeHtml(category), ' budget used" aria-valuenow="', String(width), '" aria-valuemin="0" aria-valuemax="100">', String(percentage), '%</div>',
                    '</div></article>',
                ].join('');
            });
            startOfMonthHtml += '</div>';
            startOfMonthSummaryDiv.innerHTML = startOfMonthHtml;

            let budgetedHtml = '<div class="budget-list">';
            Object.entries(monthlyBudgetFn()).filter(([category, budget]) => budget > 0 && !startOfMonthCategoriesFn().includes(category)).forEach(([category, budget]) => {
                const total = summary[category] || 0;
                const percentage = Math.round((total / budget) * 100);
                const progressBarColor = getProgressBarColor(percentage);
                const width = Math.max(0, Math.min(100, percentage));
                budgetedHtml += [
                    '<article class="budget-row">',
                    '<div class="budget-row-head"><span>', escapeHtml(category), '</span><strong>', formatVnd(total), '</strong></div>',
                    '<div class="budget-row-meta"><span>Budget ', formatVnd(budget), '</span><span>', String(percentage), '%</span></div>',
                    '<div class="progress" style="height: 8px;">',
                    '<div class="progress-bar ', progressBarColor, '" role="progressbar" style="width: ', String(width), '%;" aria-label="', escapeHtml(category), ' budget used" aria-valuenow="', String(width), '" aria-valuemin="0" aria-valuemax="100">', String(percentage), '%</div>',
                    '</div></article>',
                ].join('');
            });
            budgetedHtml += '</div>';
            budgetedSummaryDiv.innerHTML = budgetedHtml;

            const otherSpending = Object.entries(summary).filter(([category]) => {
                const budget = monthlyBudgetFn()[category];
                return (budget === undefined || budget === 0) && !startOfMonthCategoriesFn().includes(category);
            });
            let otherSpendingHtml = '<div class="other-spending-list">';
            if (otherSpending.length > 0) {
                otherSpending.sort(([, a], [, b]) => b - a).forEach(([category, total]) => {
                    otherSpendingHtml += [
                        '<div class="other-spending-row"><span>', escapeHtml(category), '</span><strong>', formatVnd(total), '</strong></div>',
                    ].join('');
                });
            } else {
                otherSpendingHtml += '<p class="section-note">No other spending this month.</p>';
            }
            otherSpendingHtml += '</div>';
            otherSpendingSummaryDiv.innerHTML = otherSpendingHtml;
        }, 10);
    }


    function renderExpenses(data) {
        expenseList.innerHTML = '';
        const cardList = document.getElementById('expense-card-list');
        if (cardList) cardList.innerHTML = '';

        const ledgerCount = document.getElementById('expense-ledger-count');
        if (ledgerCount) {
            ledgerCount.textContent = data.length === 0
                ? 'No expenses in this view'
                : data.length + (data.length === 1 ? ' expense' : ' expenses') + ' in this view';
        }
        const emptyState = document.getElementById('expense-empty-state');
        if (emptyState) emptyState.hidden = data.length !== 0;

        data.sort((a, b) => new Date(b.date) - new Date(a.date));

        const groupedExpenses = data.reduce((acc, expense) => {
            const date = String(expense.date || '').slice(0, 10);
            if (!acc[date]) acc[date] = [];
            acc[date].push(expense);
            return acc;
        }, {});

        const categoryColors = getCategoryColors();

        for (const date in groupedExpenses) {
            const separatorRow = document.createElement('tr');
            separatorRow.className = 'date-separator';
            separatorRow.style.position = 'sticky';
            separatorRow.style.top = '0';
            const separatorCell = document.createElement('td');
            separatorCell.colSpan = 4;
            separatorCell.textContent = formatLedgerDate(date);
            separatorRow.replaceChildren(separatorCell);
            expenseList.appendChild(separatorRow);

            groupedExpenses[date].forEach((expense) => {
                const color = safeColor(categoryColors[expense.category] || '#808080');
                const hasReceiptImage = Boolean(expense.receiptImageId);
                const receiptImageTitle = hasReceiptImage
                    ? 'View receipt image'
                    : 'No receipt image for this manually entered expense';
                const amountText = formatVnd(expense.amount);
                const displayDate = formatLedgerDate(expense.date);

                const row = document.createElement('tr');
                row.className = 'expense-row';
                row.innerHTML = [
                    '<td class="text-end fw-bold amount-cell" style="font-size:1.1em;font-variant-numeric:tabular-nums">', amountText, '</td>',
                    '<td>', escapeHtml(expense.description), '</td>',
                    '<td><span class="category-label"><span class="category-dot" style="background-color:', color, '"></span>', escapeHtml(expense.category), '</span></td>',
                    '<td class="actions-cell text-end">',
                    '<button type="button" class="btn btn-outline-info btn-sm receipt-image-btn" data-id="', String(expense.rowid), '" title="', receiptImageTitle, '" aria-label="', receiptImageTitle, '" ', hasReceiptImage ? '' : 'disabled', '><i class="bi bi-image" aria-hidden="true"></i></button>',
                    '<button type="button" class="btn btn-outline-secondary btn-sm" data-id="', String(expense.rowid), '" title="Edit expense" aria-label="Edit expense"><i class="bi bi-pencil" aria-hidden="true"></i></button>',
                    '<button type="button" class="btn btn-outline-danger btn-sm" data-id="', String(expense.rowid), '" title="Delete expense" aria-label="Delete expense"><i class="bi bi-trash3" aria-hidden="true"></i></button>',
                    '</td>',
                ].join('');
                expenseList.appendChild(row);

                if (cardList) {
                    const card = document.createElement('div');
                    card.className = 'expense-card';
                    card.dataset.id = expense.rowid;
                    card.innerHTML = [
                        '<div class="card-row-1">',
                        '<div class="card-category"><span class="category-dot" style="background-color:', color, '"></span><span class="card-category-name">', escapeHtml(expense.category), '</span></div>',
                        '<div class="card-amount fw-bold">', amountText, '</div>',
                        '</div>',
                        '<div class="card-row-2">',
                        '<div class="card-description text-muted">', escapeHtml(expense.description), '</div>',
                        '<div class="card-date small">', escapeHtml(displayDate), '</div>',
                        '</div>',
                        '<div class="card-row-3 text-end">',
                        '<button type="button" class="btn btn-outline-info btn-sm receipt-image-btn" data-id="', String(expense.rowid), '" title="', receiptImageTitle, '" aria-label="', receiptImageTitle, '" ', hasReceiptImage ? '' : 'disabled', '><i class="bi bi-image" aria-hidden="true"></i></button>',
                        '<button type="button" class="btn btn-outline-secondary btn-sm" data-id="', String(expense.rowid), '" title="Edit expense" aria-label="Edit expense"><i class="bi bi-pencil" aria-hidden="true"></i></button>',
                        '<button type="button" class="btn btn-outline-danger btn-sm" data-id="', String(expense.rowid), '" title="Delete expense" aria-label="Delete expense"><i class="bi bi-trash3" aria-hidden="true"></i></button>',
                        '</div>',
                    ].join('');
                    cardList.appendChild(card);
                }
            });
        }
    }


    function showReceiptImage(expenseId) {
        const expense = allExpensesForMonth.find(item => String(item.rowid) === String(expenseId));
        if (!expense?.receiptImageId) return;

        receiptImagePreview.src = `/api/expenses/receipt-image?expenseId=${encodeURIComponent(expense.rowid)}`;
        receiptImagePreview.alt = `Receipt image for ${expense.description}`;
        receiptImageModal.show();
    }

    // --- Local filtering function ---
    function applyFilter() {
        const selectedCategory = categoryFilter.value;
        if (selectedCategory === 'All') {
            renderExpenses(allExpensesForMonth);
        } else {
            const filteredExpenses = allExpensesForMonth.filter(expense => expense.category === selectedCategory);
            renderExpenses(filteredExpenses);
        }
    }

    async function fetchExpensesForMonth() {
        const [year, month] = monthPicker.value.split('-');
        try {
            const response = await fetch(`${apiUrl}?year=${year}&month=${month}`);
            if (response.ok) {
                allExpensesForMonth = await response.json();
                renderSummaries(allExpensesForMonth); // Render summaries based on all data
                applyFilter(); // Apply the current filter to the transaction list
            } else {
                console.error('Failed to fetch expenses:', await response.text());
                expenseList.innerHTML = '<tr><td colspan="4" class="text-center">Error loading data.</td></tr>';
                totalSummaryDiv.innerHTML = '';
                dailySpendingSummaryDiv.innerHTML = '';
                startOfMonthSummaryDiv.innerHTML = '';
                budgetedSummaryDiv.innerHTML = '';
                otherSpendingSummaryDiv.innerHTML = '';
            }
        } catch (error) {
            console.error('Error fetching expenses:', error);
            expenseList.innerHTML = '<tr><td colspan="4" class="text-center">Could not connect to the server.</td></tr>';
            totalSummaryDiv.innerHTML = '';
            dailySpendingSummaryDiv.innerHTML = '';
            startOfMonthSummaryDiv.innerHTML = '';
            budgetedSummaryDiv.innerHTML = '';
            otherSpendingSummaryDiv.innerHTML = '';
        }
    }

    async function addExpense(e) {
        e.preventDefault();
        if (!validateAndHighlight()) {
            return;
        }

        // Disable button to prevent multiple submissions
        addExpenseBtn.disabled = true;

        const newExpense = {
            date: dateInput.value,
            amount: parseInt(amountInput.value.replace(/\./g, '')),
            description: descriptionInput.value,
            category: categoryInput.value,
        };

        try {
            const response = await fetch(apiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(newExpense),
            });

            if (response.ok) {
                console.log('Expense sent successfully!');
                fetchExpensesForMonth(); // Refetch all data for the month
                expenseForm.reset();
                dateInput.value = todayString;
            } else {
                console.error('Failed to send expense:', await response.text());
                alert(`Failed to add expense. Server responded: ${response.statusText}. Please try again.`);
            }
        } catch (error) {
            console.error('Error sending expense:', error);
            alert('Could not connect to the server to add the expense.');
        } finally {
            addExpenseBtn.disabled = false;
        }
    }

    function modifyExpense(e) {
        const expenseId = e.target.getAttribute('data-id');
        const expenseToModify = allExpensesForMonth.find(exp => exp.rowid == expenseId);

        if (expenseToModify) {
            modifyExpenseIdInput.value = expenseToModify.rowid;
            modifyDateInput.value = expenseToModify.date;
            modifyAmountInput.value = formatNumber(expenseToModify.amount.toString());
            modifyDescriptionInput.value = expenseToModify.description;
            // If the expense's category is not in the dropdown (e.g. deleted from settings),
            // add it as an option so the value is preserved when editing
            const catExists = Array.from(modifyCategoryInput.options).some(
                opt => opt.value === expenseToModify.category
            );
            if (!catExists) {
                const opt = document.createElement('option');
                opt.value = expenseToModify.category;
                opt.textContent = expenseToModify.category + ' (deleted)';
                opt.style.fontStyle = 'italic';
                opt.style.color = '#6c757d';
                modifyCategoryInput.appendChild(opt);
            }
            modifyCategoryInput.value = expenseToModify.category;
            // Prevent auto-suggest from immediately overriding on modal open
            modifyExpenseModal.show();
        }
    }

    async function handleConfirmModify() {
        const expenseId = modifyExpenseIdInput.value;
        const updatedExpense = {
            id: parseInt(expenseId),
            date: modifyDateInput.value,
            amount: parseInt(modifyAmountInput.value.replace(/\./g, '')),
            description: modifyDescriptionInput.value,
            category: modifyCategoryInput.value,
        };

        try {
            const response = await fetch(apiUrl, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(updatedExpense),
            });

            if (response.ok) {
                console.log('Expense updated successfully!');
                fetchExpensesForMonth(); // Refetch all data for the month
            } else {
                console.error('Failed to update expense:', await response.text());
                alert('Error: Could not update the expense on the server.');
            }
        } catch (error) {
            console.error('Error updating expense:', error);
            alert('Error: Could not connect to the server to update the expense.');
        } finally {
            modifyExpenseModal.hide();
        }
    }

    async function deleteExpense(e) {
        if (!e.target.classList.contains('btn-danger') && !e.target.classList.contains('btn-outline-danger')) return;

        const expenseId = e.target.getAttribute('data-id');
        const expenseToDelete = allExpensesForMonth.find(exp => exp.rowid == expenseId);

        if (expenseToDelete) {
            // Set modal content and store data
            deleteModalBody.textContent = `You are attempting to delete the expense for '${expenseToDelete.description}' from ${expenseToDelete.date}.`;
            confirmDeleteBtn.dataset.id = expenseId;
            confirmDeleteBtn.dataset.amount = expenseToDelete.amount;

            // Reset form state
            deleteAmountInput.value = '';
            confirmDeleteBtn.disabled = true;
            deleteWarning.style.display = 'none';
            deleteAmountInput.classList.remove('is-invalid');
            
            deleteConfirmModal.show();
        }
    }

    function validateDeleteConfirmation() {
        const correctAmount = confirmDeleteBtn.dataset.amount;
        const enteredAmount = deleteAmountInput.value.replace(/\./g, '');

        if (correctAmount === enteredAmount) {
            confirmDeleteBtn.disabled = false;
            deleteAmountInput.classList.remove('is-invalid');
            deleteWarning.style.display = 'none';
        } else {
            confirmDeleteBtn.disabled = true;
            if (deleteAmountInput.value) { // Only show warning if user has typed something
                deleteAmountInput.classList.add('is-invalid');
                deleteWarning.style.display = 'block';
            }
        }
    }

    deleteAmountInput.addEventListener('input', (e) => {
        // Removed cursor position logic for testing in JSDOM
        const formattedValue = formatNumber(e.target.value);
        e.target.value = formattedValue;
        
        validateDeleteConfirmation();
    });

    async function handleConfirmDelete() {
        const expenseId = confirmDeleteBtn.dataset.id;
        if (!expenseId) return;

        try {
            const response = await fetch(apiUrl, {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: expenseId }),
            });

            if (response.ok) {
                console.log('Expense deleted successfully!');
                fetchExpensesForMonth(); // Refetch all data for the month
            } else {
                console.error('Failed to delete expense:', await response.text());
                alert('Error: Could not delete the expense from the server.');
            }
        } catch (error) {
            console.error('Error deleting expense:', error);
            alert('Error: Could not connect to the server to delete the expense.');
        } finally {
            deleteConfirmModal.hide();
        }
    }

    [dateInput, amountInput, descriptionInput, categoryInput].forEach(input => {
        input.addEventListener('input', () => {
            checkFormValidity();
            if (input === amountInput) {
                const val = amountInput.value.replace(/\./g, '');
                if (val !== '' && val !== '-') {
                    amountInput.classList.remove('is-invalid');
                }
            } else if (input.value.trim() !== '') {
                input.classList.remove('is-invalid');
            }
        });
    });


    monthPicker.addEventListener('change', fetchExpensesForMonth);
    categoryFilter.addEventListener('change', applyFilter); // Just apply the filter locally
    chooseReceiptBtn.addEventListener('click', () => receiptFileInput.click());
    captureReceiptBtn.addEventListener('click', () => receiptCameraInput.click());
    receiptFileInput.addEventListener('change', () => {
        selectReceiptFiles(receiptFileInput.files, receiptFileInput);
    });
    receiptCameraInput.addEventListener('change', () => {
        selectReceiptFiles(receiptCameraInput.files, receiptCameraInput);
    });
    receiptScanBtn.addEventListener('click', extractReceipt);
    expenseForm.addEventListener('submit', addExpense);
    expenseList.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        if (btn.classList.contains('receipt-image-btn')) {
            showReceiptImage(btn.dataset.id);
        } else if (btn.classList.contains('btn-outline-danger') || btn.classList.contains('btn-danger')) {
            deleteExpense({ target: btn });
        } else if (btn.classList.contains('btn-outline-secondary') || btn.classList.contains('btn-info')) {
            modifyExpense({ target: btn });
        }
    });

    const cardListEl = document.getElementById('expense-card-list');
    if (cardListEl) {
        cardListEl.addEventListener('click', (e) => {
            const btn = e.target.closest('button');
            if (!btn) return;
            if (btn.classList.contains('receipt-image-btn')) {
                showReceiptImage(btn.dataset.id);
            } else if (btn.classList.contains('btn-outline-danger') || btn.classList.contains('btn-danger')) {
                deleteExpense({ target: btn });
            } else if (btn.classList.contains('btn-outline-secondary') || btn.classList.contains('btn-info')) {
                modifyExpense({ target: btn });
            }
        });
    }
    confirmDeleteBtn.addEventListener('click', handleConfirmDelete);
    confirmModifyBtn.addEventListener('click', handleConfirmModify);
    document.getElementById('receipt-image-modal')?.addEventListener('hidden.bs.modal', () => {
        receiptImagePreview.src = '';
    });

    // Initial load
    fetchExpensesForMonth();
    checkFormValidity();


    // Listen for theme changes to update chart colors without re-fetching
    window.addEventListener('theme-changed', function() {
      applyThemeToChart(expenseChart);
      applyThemeToChart(burndownChart);
    });
    return {
        fetchExpensesForMonth,
        addExpense,
        modifyExpense,
        deleteExpense,
        handleConfirmModify,
        handleConfirmDelete,
        checkFormValidity,
        validateAndHighlight,
        renderChart,
        renderSummaries,
        renderExpenses,
        applyFilter,
        formatNumber,
        getProgressBarColor,
        extractReceipt,
        selectReceiptFiles,
        validateDeleteConfirmation
    };
}

document.addEventListener('DOMContentLoaded', () => {
    // Initialize settings system
    initSettings();
    document.getElementById('settings-btn').addEventListener('click', openSettingsModal);
    document.getElementById('theme-toggle-btn')?.addEventListener('click', toggleTheme);

    // Populate category dropdowns from settings
    populateCategorySelect(document.getElementById('category'), { placeholder: 'Select a category' });
    populateCategorySelect(document.getElementById('modify-category'));
    populateCategorySelect(document.getElementById('category-filter'), { includeAll: true });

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
    const app = createExpenseTrackerApp(domElements);

    function settingsFingerprint() {
        return JSON.stringify({
            categories: getCategories(),
            colors: getCategoryColors(),
            budgets: getBudgets(),
            totalBudget: getTotalBudget(),
            startOfMonth: getStartOfMonthCategories(),
        });
    }

    let previousSettings = settingsFingerprint();

    // Re-populate category dropdowns when settings change
    window.addEventListener('settings-changed', () => {
        const nextSettings = settingsFingerprint();
        if (nextSettings === previousSettings) return;
        previousSettings = nextSettings;
        populateCategorySelect(document.getElementById('category'), { placeholder: 'Select a category' });
        populateCategorySelect(document.getElementById('modify-category'));
        populateCategorySelect(document.getElementById('category-filter'), { includeAll: true });
        app.fetchExpensesForMonth();
    });
});
