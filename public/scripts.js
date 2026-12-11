import {
  getCategories, getCategoryOrder, getCategoryColors,
  getBudgets, getTotalBudget, getStartOfMonthCategories,
  populateCategorySelect, initSettings, openSettingsModal, toggleTheme,
} from './settings.js';
import { applyThemeToChart } from './chartTheme.js';
import { escapeHtml, safeColor } from './escapeHtml.js';

const apiUrl = '/api/expense';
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
        receiptScanBtn, receiptScanStatus, receiptScanResults
    } = domElements;

    let expenseChart = null;
    let burndownChart = null;
    let allExpensesForMonth = [];
    let selectedReceiptFile = null;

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

    function setReceiptBusy(busy) {
        receiptFileInput.disabled = busy;
        receiptCameraInput.disabled = busy;
        chooseReceiptBtn.disabled = busy;
        captureReceiptBtn.disabled = busy;
        receiptScanBtn.disabled = busy || !selectedReceiptFile;
        receiptScanBtn.textContent = busy ? 'Reading receipt...' : 'Extract expenses';
    }

    function selectReceiptFile(file, sourceInput) {
        if (!file) return;
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
            selectedReceiptFile = null;
            setReceiptStatus('Choose a JPEG, PNG, or WebP image.', 'danger');
            setReceiptBusy(false);
            return;
        }
        if (file.size > 8 * 1024 * 1024) {
            selectedReceiptFile = null;
            setReceiptStatus('Receipt image must be 8 MB or smaller.', 'danger');
            setReceiptBusy(false);
            return;
        }

        selectedReceiptFile = file;
        const otherInput = sourceInput === receiptFileInput ? receiptCameraInput : receiptFileInput;
        otherInput.value = '';
        receiptScanResults.replaceChildren();
        setReceiptStatus(`${file.name} selected.`);
        setReceiptBusy(false);
    }

    function fillExpenseFromReceipt(item) {
        dateInput.value = item.date || todayString;
        amountInput.value = formatNumber(String(item.amount));
        descriptionInput.value = item.description;

        const categoryExists = Array.from(categoryInput.options)
            .some(option => option.value === item.category);
        if (!categoryExists && item.category) {
            categoryInput.add(new Option(item.category, item.category));
        }
        categoryInput.value = item.category;

        checkFormValidity();
        descriptionInput.focus();
        setReceiptStatus('Expense fields filled. Review them, then add the expense.', 'success');
    }

    function renderReceiptItems(receipt) {
        receiptScanResults.replaceChildren();
        if (!receipt.items?.length) {
            setReceiptStatus('No readable expenses were found in this image.', 'warning');
            return;
        }

        const title = document.createElement('div');
        title.className = 'fw-semibold mb-2';
        title.textContent = `${receipt.items.length} expense${receipt.items.length === 1 ? '' : 's'} found`;
        receiptScanResults.appendChild(title);

        const list = document.createElement('div');
        list.className = 'list-group';
        receipt.items.forEach((item) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'list-group-item list-group-item-action d-flex justify-content-between align-items-center gap-3 text-start';

            const details = document.createElement('span');
            const description = document.createElement('span');
            description.className = 'd-block fw-semibold';
            description.textContent = item.description;
            const metadata = document.createElement('span');
            metadata.className = 'd-block small text-secondary';
            metadata.textContent = `${item.date} · ${item.category}`;
            details.append(description, metadata);

            const amount = document.createElement('span');
            amount.className = 'fw-bold text-nowrap';
            amount.textContent = new Intl.NumberFormat('vi-VN', {
                style: 'currency',
                currency: 'VND',
            }).format(item.amount);

            button.append(details, amount);
            button.addEventListener('click', () => fillExpenseFromReceipt(item));
            list.appendChild(button);
        });
        receiptScanResults.appendChild(list);

        fillExpenseFromReceipt(receipt.items[0]);
        if (receipt.items.length > 1) {
            setReceiptStatus('First expense filled. Choose another result to fill it into the form.', 'success');
        }
    }

    async function extractReceipt() {
        const file = selectedReceiptFile;
        if (!file) return;
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
            setReceiptStatus('Choose a JPEG, PNG, or WebP image.', 'danger');
            return;
        }
        if (file.size > 8 * 1024 * 1024) {
            setReceiptStatus('Receipt image must be 8 MB or smaller.', 'danger');
            return;
        }

        receiptScanResults.replaceChildren();
        setReceiptBusy(true);
        setReceiptStatus('Reading receipt...');

        const formData = new FormData();
        formData.append('image', file);
        formData.append('categories', JSON.stringify(getCategories()));

        try {
            const response = await fetch('/api/expenses/extract', {
                method: 'POST',
                body: formData,
            });
            const responseText = await response.text();
            if (!response.ok) {
                throw new Error(responseText || `Receipt extraction failed (${response.status}).`);
            }

            const receipt = JSON.parse(responseText);
            renderReceiptItems(receipt);
        } catch (error) {
            console.error('Error extracting receipt:', error);
            setReceiptStatus(error.message || 'Could not read this receipt. Try another image.', 'danger');
        } finally {
            setReceiptBusy(false);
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
            type: 'pie',
            data: {
                labels: chartLabels,
                datasets: [{
                    label: 'Spending by Category',
                    data: chartData,
                    backgroundColor: chartColors,
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'top' },
                    title: { display: true, text: 'Spending Distribution' }
                }
            }
        });
        applyThemeToChart(expenseChart);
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
                        borderColor: '#36A2EB',
                        fill: false,
                        tension: 0
                    },
                    {
                        label: 'Expected Spending',
                        data: expected,
                        borderColor: '#FF6384',
                        borderDash: [5, 5],
                        fill: false,
                        tension: 0
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'top' },
                    title: { display: true, text: 'Daily Spending Burndown' }
                }
            }
        });
        applyThemeToChart(burndownChart);
    }

    function renderSummaries(data) {
        const summary = data.reduce((acc, expense) => {
            const category = expense.category;
            const amount = expense.amount;
            if (!acc[category]) {
                acc[category] = 0;
            }
            acc[category] += amount;
            return acc;
        }, {});

        renderChart(summary);
        renderBurndownChart(data);

        // Clear existing content to reset animations
        totalSummaryDiv.innerHTML = '';
        dailySpendingSummaryDiv.innerHTML = '';
        startOfMonthSummaryDiv.innerHTML = '';
        budgetedSummaryDiv.innerHTML = '';
        otherSpendingSummaryDiv.innerHTML = '';

        // Recalculate and render with animation
        setTimeout(() => {
            const totalSpent = Object.values(summary).reduce((sum, total) => sum + total, 0);
            const totalBudget = totalBudgetFn(); const totalPercentage = totalBudget > 0 ? Math.round((totalSpent / totalBudget) * 100) : 0;
            const totalProgressBarColor = getProgressBarColor(totalPercentage);

            totalSummaryDiv.innerHTML = `
                <div class="card text-center">
                    <div class="card-header">Monthly Summary</div>
                    <div class="card-body">
                        <h5 class="card-title">Total Spent: ${new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(totalSpent)}</h5>
                        <p class="card-text">Total Budget: ${new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(totalBudgetFn())}</p>
                        <div class="progress" style="height: 25px;">
                            <div class="progress-bar ${totalProgressBarColor}" role="progressbar" style="width: ${totalPercentage}%;" aria-valuenow="${totalPercentage}" aria-valuemin="0" aria-valuemax="100">${totalPercentage}%</div>
                        </div>
                    </div>
                </div>
            `;

            const dailySpendingCategories = categoryOrderFn().filter(category => (monthlyBudgetFn()[category] || 0) > 0 && !startOfMonthCategoriesFn().includes(category));
            const dailySpent = dailySpendingCategories.reduce((sum, category) => sum + (summary[category] || 0), 0);
            const dailyBudget = dailySpendingCategories.reduce((sum, category) => sum + (monthlyBudgetFn()[category] || 0), 0);
            const dailyPercentage = dailyBudget > 0 ? Math.round((dailySpent / dailyBudget) * 100) : 0;
            const dailyProgressBarColor = getProgressBarColor(dailyPercentage);

            dailySpendingSummaryDiv.innerHTML = `
                <div class="card text-center">
                    <div class="card-header">
                        Daily Spending Summary
                        <i class="bi bi-question-circle-fill" data-bs-toggle="tooltip" data-bs-placement="top" title="Excludes start-of-month and unbudgeted categories."></i>
                    </div>
                    <div class="card-body">
                        <h5 class="card-title">Total Spent: ${new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(dailySpent)}</h5>
                        <p class="card-text">Total Budget: ${new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(dailyBudget)}</p>
                        <div class="progress" style="height: 20px;">
                            <div class="progress-bar ${dailyProgressBarColor}" role="progressbar" style="width: ${dailyPercentage}%;" aria-valuenow="${dailyPercentage}" aria-valuemin="0" aria-valuemax="100">${dailyPercentage}%</div>
                        </div>
                    </div>
                </div>
            `;

            let startOfMonthHtml = '<h5>Start-of-month Spending</h5><div class="row">';
            startOfMonthCategoriesFn().forEach(category => {
                const budget = monthlyBudgetFn()[category] || 0;
                const total = summary[category] || 0;
                const percentage = budget > 0 ? Math.round((total / budget) * 100) : 0;
                const progressBarColor = getProgressBarColor(percentage);
                startOfMonthHtml += `
                    <div class="col-md-4 col-sm-6 mb-3">
                        <div class="card">
                            <div class="card-body">
                                <h6 class="card-title text-center">${escapeHtml(category)}</h6>
                                <p class="card-text fs-5 text-center">${new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(total)}</p>
                                <p class="card-text small text-center text-muted">Budget: ${new Intl.NumberFormat('vi-VN').format(budget)} ₫</p>
                                <div class="progress" style="height: 20px;">
                                    <div class="progress-bar ${progressBarColor}" role="progressbar" style="width: ${percentage}%;" aria-valuenow="${percentage}" aria-valuemin="0" aria-valuemax="100">${percentage}%</div>
                                </div>
                            </div>
                        </div>
                    </div>
                `;
            });
            startOfMonthHtml += '</div>';
            startOfMonthSummaryDiv.innerHTML = startOfMonthHtml;

            let budgetedHtml = '<h5>Budgeted Categories</h5><div class="row">';
            Object.entries(monthlyBudgetFn()).filter(([category, budget]) => budget > 0 && !startOfMonthCategoriesFn().includes(category)).forEach(([category, budget]) => {
                const total = summary[category] || 0;
                const percentage = Math.round((total / budget) * 100);
                const progressBarColor = getProgressBarColor(percentage);
                budgetedHtml += `
                    <div class="col-md-4 col-sm-6 mb-3">
                        <div class="card">
                            <div class="card-body">
                                <h6 class="card-title text-center">${escapeHtml(category)}</h6>
                                <p class="card-text fs-5 text-center">${new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(total)}</p>
                                <p class="card-text small text-center text-muted">Budget: ${new Intl.NumberFormat('vi-VN').format(budget)} ₫</p>
                                <div class="progress" style="height: 20px;">
                                    <div class="progress-bar ${progressBarColor}" role="progressbar" style="width: ${percentage}%;" aria-valuenow="${percentage}" aria-valuemin="0" aria-valuemax="100">${percentage}%</div>
                                </div>
                            </div>
                        </div>
                    </div>
                `;
            });
            budgetedHtml += '</div>';
            budgetedSummaryDiv.innerHTML = budgetedHtml;

            const otherSpending = Object.entries(summary).filter(([category]) => {
            const budget = monthlyBudgetFn()[category];
            return (budget === undefined || budget === 0) && !startOfMonthCategoriesFn().includes(category);
          });
            let otherSpendingHtml = '<h5>Other Spending</h5><div class="row">';
            if (otherSpending.length > 0) {
                otherSpending.sort(([, a], [, b]) => b - a).forEach(([category, total]) => {
                    otherSpendingHtml += `
                        <div class="col-md-4 col-sm-6 mb-3">
                            <div class="card">
                                <div class="card-body text-center">
                                    <h6 class="card-title">${escapeHtml(category)}</h6>
                                    <p class="card-text fs-5">${new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(total)}</p>
                                </div>
                            </div>
                        </div>
                    `;
                });
            } else {
                otherSpendingHtml += '<p>No other spending this month.</p>';
            }
            otherSpendingHtml += '</div>';
            otherSpendingSummaryDiv.innerHTML = otherSpendingHtml;

            // Initialize tooltips after rendering
            const tooltipTriggerList = document.querySelectorAll('[data-bs-toggle="tooltip"]');
            [...tooltipTriggerList].map(tooltipTriggerEl => new bootstrap.Tooltip(tooltipTriggerEl));
        }, 10); // A small delay to allow the browser to render the cleared state first
    }

    function renderExpenses(data) {
        expenseList.innerHTML = "";
        const cardList = document.getElementById("expense-card-list");
        if (cardList) cardList.innerHTML = "";

        data.sort((a, b) => new Date(b.date) - new Date(a.date));

        const groupedExpenses = data.reduce((acc, expense) => {
            const date = expense.date;
            if (!acc[date]) {
                acc[date] = [];
            }
            acc[date].push(expense);
            return acc;
        }, {});

        const categoryColors = getCategoryColors();

        for (const date in groupedExpenses) {
            const separatorRow = document.createElement("tr");
            separatorRow.className = "date-separator";
            separatorRow.style.position = "sticky";
            separatorRow.style.top = "0";
            separatorRow.textContent = date;
            const separatorCell = document.createElement('td');
            separatorCell.colSpan = 4;
            separatorCell.textContent = date;
            separatorRow.replaceChildren(separatorCell);
            expenseList.appendChild(separatorRow);

            groupedExpenses[date].forEach((expense) => {
                const color = safeColor(categoryColors[expense.category] || "#808080");
                const row = document.createElement("tr");
                row.className = "expense-row";
                row.innerHTML = `
                    <td class="text-end fw-bold amount-cell" style="font-size:1.1em;font-variant-numeric:tabular-nums">${new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" }).format(expense.amount)}</td>
                    <td>${escapeHtml(expense.description)}</td>
                    <td><span class="category-dot" style="background-color:${color}"></span>${escapeHtml(expense.category)}</td>
                    <td class="actions-cell">
                        <button class="btn btn-outline-secondary btn-sm me-1" data-id="${expense.rowid}" title="Edit expense" aria-label="Edit expense"><i class="bi bi-pencil"></i></button>
                        <button class="btn btn-outline-danger btn-sm" data-id="${expense.rowid}" title="Delete expense" aria-label="Delete expense"><i class="bi bi-trash3"></i></button>
                    </td>
                `;
                expenseList.appendChild(row);

                if (cardList) {
                    const card = document.createElement("div");
                    card.className = "expense-card";
                    card.dataset.id = expense.rowid;
                    card.innerHTML = `
                        <div class="card-row-1">
                            <div class="card-category">
                                <span class="category-dot" style="background-color:${color}"></span>
                                <span class="card-category-name">${escapeHtml(expense.category)}</span>
                            </div>
                            <div class="card-amount fw-bold">${new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" }).format(expense.amount)}</div>
                        </div>
                        <div class="card-row-2">
                            <div class="card-description text-muted">${escapeHtml(expense.description)}</div>
                            <div class="card-date small">${escapeHtml(expense.date)}</div>
                        </div>
                        <div class="card-row-3 text-end">
                            <button class="btn btn-outline-secondary btn-sm me-1" data-id="${expense.rowid}" title="Edit expense" aria-label="Edit expense"><i class="bi bi-pencil"></i></button>
                            <button class="btn btn-outline-danger btn-sm" data-id="${expense.rowid}" title="Delete expense" aria-label="Delete expense"><i class="bi bi-trash3"></i></button>
                        </div>
                    `;
                    cardList.appendChild(card);
                }
            });
        }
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
        selectReceiptFile(receiptFileInput.files?.[0], receiptFileInput);
    });
    receiptCameraInput.addEventListener('change', () => {
        selectReceiptFile(receiptCameraInput.files?.[0], receiptCameraInput);
    });
    receiptScanBtn.addEventListener('click', extractReceipt);
    expenseForm.addEventListener('submit', addExpense);
    expenseList.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        if (btn.classList.contains('btn-outline-danger') || btn.classList.contains('btn-danger')) {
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
            if (btn.classList.contains('btn-outline-danger') || btn.classList.contains('btn-danger')) {
                deleteExpense({ target: btn });
            } else if (btn.classList.contains('btn-outline-secondary') || btn.classList.contains('btn-info')) {
                modifyExpense({ target: btn });
            }
        });
    }
    confirmDeleteBtn.addEventListener('click', handleConfirmDelete);
    confirmModifyBtn.addEventListener('click', handleConfirmModify);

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
        fillExpenseFromReceipt,
        selectReceiptFile,
        validateDeleteConfirmation
    };
}

document.addEventListener('DOMContentLoaded', () => {
    // Initialize settings system
    initSettings();
    document.getElementById('settings-btn').addEventListener('click', openSettingsModal);
    document.getElementById('theme-toggle-btn')?.addEventListener('click', toggleTheme);

    // Set initial theme icon
    const initialSettings = Object.assign({ theme: 'light' }, JSON.parse(localStorage.getItem('expense_tracker_settings') || '{}'));
    const initIcon = document.querySelector('#theme-toggle-btn i');
    if (initIcon) {
      initIcon.className = initialSettings.theme === 'dark' ? 'bi bi-moon-fill' : 'bi bi-sun-fill';
    }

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
        receiptFileInput: document.getElementById('receipt-file-input'),
        receiptCameraInput: document.getElementById('receipt-camera-input'),
        chooseReceiptBtn: document.getElementById('choose-receipt-btn'),
        captureReceiptBtn: document.getElementById('capture-receipt-btn'),
        receiptScanBtn: document.getElementById('scan-receipt-btn'),
        receiptScanStatus: document.getElementById('receipt-scan-status'),
        receiptScanResults: document.getElementById('receipt-scan-results')
    };
    const app = createExpenseTrackerApp(domElements);

    // Re-populate category dropdowns when settings change
    window.addEventListener('settings-changed', () => {
        populateCategorySelect(document.getElementById('category'), { placeholder: 'Select a category' });
        populateCategorySelect(document.getElementById('modify-category'));
        populateCategorySelect(document.getElementById('category-filter'), { includeAll: true });
    populateCategorySelect(document.getElementById('category-filter'), { includeAll: true });
        app.fetchExpensesForMonth();
    });
});
