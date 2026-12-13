import { getCategories } from './settings.js';

// Keep failed uploads on this device, including across page reloads.
const database = typeof indexedDB === 'undefined' ? null : new Promise((resolve, reject) => {
  const request = indexedDB.open('failed-receipts', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('images', { keyPath: 'id' });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function transact(mode, action) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('images', mode);
    const request = action(transaction.objectStore('images'));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export async function keepFailedReceipt(item) {
  await transact('readwrite', store => store.put({
    id: item.archiveId ||= crypto.randomUUID(), file: item.archiveFile || item.file, error: item.error, createdAt: Date.now(),
  }));
  await renderFailedReceipts();
}

export async function renderFailedReceipts() {
  const host = document.getElementById('failed-receipts');
  if (!host) return;
  const records = await transact('readonly', store => store.getAll());
  host.replaceChildren();
  for (const record of records.sort((a, b) => b.createdAt - a.createdAt)) {
    const row = document.createElement('div');
    row.className = 'border rounded p-3 mb-2';
    const name = document.createElement('div');
    name.textContent = record.file.name;
    const status = document.createElement('p');
    status.className = 'small text-muted';
    status.textContent = record.error;
    row.append(name, status);
    const button = (label, handler) => {
      const element = document.createElement('button');
      element.type = 'button';
      element.className = 'btn btn-outline-secondary btn-sm me-2';
      element.textContent = label;
      element.onclick = handler;
      row.append(element);
      return element;
    };
    button('View / enter manually', () => {
      const image = document.createElement('img');
      image.className = 'img-fluid mt-3';
      image.alt = record.file.name;
      const url = URL.createObjectURL(record.file);
      image.onload = image.onerror = () => URL.revokeObjectURL(url);
      image.src = url;
      row.append(image);
      document.getElementById('expense-form')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    const retry = button('Retry scan', async () => {
      retry.disabled = true;
      status.textContent = 'Scanning…';
      try {
        const form = new FormData();
        form.append('image', record.file, record.file.name);
        form.append('categories', JSON.stringify(getCategories()));
        const response = await fetch('/api/expenses/extract?save=true', { method: 'POST', body: form });
        if (!response.ok) throw new Error(await response.text());
        const receipt = await response.json();
        if (!receipt.saved || !receipt.items?.length) throw new Error('No expenses were read. View the image and enter them manually.');
        await transact('readwrite', store => store.delete(record.id));
        location.reload();
      } catch (error) {
        status.textContent = error.message;
        retry.disabled = false;
      }
    });
    button('Remove from archive', async () => {
      if (!confirm('Remove this saved receipt image?')) return;
      await transact('readwrite', store => store.delete(record.id));
      await renderFailedReceipts();
    });
    host.append(row);
  }
  if (!records.length) host.textContent = 'No failed receipts saved.';
}

if (typeof indexedDB !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => renderFailedReceipts().catch(console.error));
}
