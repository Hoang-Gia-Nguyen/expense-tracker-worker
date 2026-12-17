const currencyFormatter = new Intl.NumberFormat('vi-VN', {
  style: 'currency',
  currency: 'VND',
  maximumFractionDigits: 0,
});

const integerFormatter = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 0,
});

const quantityFormatter = new Intl.NumberFormat('vi-VN', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 3,
});

const MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function formatVnd(value) {
  const number = Number(value);
  return currencyFormatter.format(Number.isFinite(number) ? number : 0);
}

export function formatNumber(value) {
  const number = Number(value);
  return integerFormatter.format(Number.isFinite(number) ? number : 0);
}

export function formatQuantity(value) {
  const number = Number(value);
  return quantityFormatter.format(Number.isFinite(number) ? number : 0);
}

export function formatCompactVnd(value) {
  const number = Number(value) || 0;
  const absolute = Math.abs(number);
  if (absolute >= 1_000_000_000) {
    return (number / 1_000_000_000).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + 'B ₫';
  }
  if (absolute >= 1_000_000) {
    return (number / 1_000_000).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + 'M ₫';
  }
  if (absolute >= 1_000) {
    return (number / 1_000).toLocaleString('vi-VN', { maximumFractionDigits: 0 }) + 'K ₫';
  }
  return formatVnd(number);
}

function parseDateParts(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  return { year: match[1], month: Number(match[2]), day: Number(match[3]) };
}

export function formatLedgerDate(value) {
  const parts = parseDateParts(value);
  if (!parts || parts.month < 1 || parts.month > 12) return String(value || '');
  return parts.day + ' ' + MONTHS_SHORT[parts.month - 1] + ' ' + parts.year;
}

export function formatMonthLabel(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})/);
  if (!match) return String(value || '');
  const monthIndex = Number(match[2]) - 1;
  if (monthIndex < 0 || monthIndex > 11) return String(value || '');
  return MONTHS_LONG[monthIndex] + ' ' + match[1];
}

export function formatMonthShort(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})/);
  if (!match) return String(value || '');
  const monthIndex = Number(match[2]) - 1;
  if (monthIndex < 0 || monthIndex > 11) return String(value || '');
  return MONTHS_SHORT[monthIndex] + ' ' + match[1];
}
