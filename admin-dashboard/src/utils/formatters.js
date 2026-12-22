/**
 * Currency formatter for Indian Rupees (₹)
 */
export function formatCurrency(amount) {
  const num = parseFloat(amount) || 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
    minimumFractionDigits: num % 1 === 0 ? 0 : 2
  }).format(num);
}

/**
 * Number formatter with standard Indian grouping (lakhs/crores)
 */
export function formatNumber(num) {
  const val = Number(num) || 0;
  return new Intl.NumberFormat('en-IN').format(val);
}

/**
 * Format timestamp to readable date/time (e.g. 02 Sep 2026, 07:15 PM)
 */
export function formatDateTime(dateStr) {
  if (!dateStr) return '—';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  } catch (e) {
    return '—';
  }
}

/**
 * Format date only (e.g. 02 Sep 2026)
 */
export function formatDate(dateStr) {
  if (!dateStr) return '—';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  } catch (e) {
    return '—';
  }
}

/**
 * Format percentage change with +/- sign
 */
export function formatPercentage(pct) {
  const num = parseFloat(pct) || 0;
  const sign = num > 0 ? '+' : '';
  return `${sign}${num.toFixed(1)}%`;
}
