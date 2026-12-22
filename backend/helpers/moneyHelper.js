/**
 * GRB Billing — Money & Financial Calculation Helper
 * Uses exact integer paise arithmetic to eliminate floating point precision drift.
 * (1 Rupee = 100 Paise)
 */

/**
 * Converts any numeric or string currency value into integer paise.
 * Avoids float multiplication errors (e.g. 99.95 * 100 -> 9995).
 *
 * @param {number|string} val
 * @returns {number} integer paise
 */
function toPaise(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') {
    if (isNaN(val) || !isFinite(val)) return 0;
    val = val.toFixed(2);
  }
  val = String(val).trim();
  if (!val) return 0;

  const isNeg = val.startsWith('-');
  if (isNeg) val = val.slice(1);

  const parts = val.split('.');
  const rupees = parseInt(parts[0] || '0', 10);
  let paiseStr = (parts[1] || '').padEnd(2, '0').slice(0, 2);
  const paise = parseInt(paiseStr || '0', 10);

  const totalPaise = (rupees * 100) + paise;
  return isNeg ? -totalPaise : totalPaise;
}

/**
 * Converts integer paise into a float number with 2 decimals.
 * @param {number} paise
 * @returns {number}
 */
function toRupees(paise) {
  return Number((paise / 100).toFixed(2));
}

/**
 * Converts integer paise into a formatted string with 2 decimals.
 * @param {number} paise
 * @returns {string} e.g. "105.00"
 */
function toRupeesStr(paise) {
  return (paise / 100).toFixed(2);
}

/**
 * Calculates item total in integer paise.
 * @param {number|string} price
 * @param {number|string} quantity
 * @returns {number} paise
 */
function calcItemTotalPaise(price, quantity) {
  const pricePaise = toPaise(price);
  const qty = parseInt(quantity, 10) || 0;
  return pricePaise * qty;
}

/**
 * Calculates bill subtotal in integer paise.
 * @param {Array<{price: number|string, quantity: number|string}>} items
 * @returns {number} paise
 */
function calcSubtotalPaise(items) {
  if (!Array.isArray(items)) return 0;
  return items.reduce((sum, item) => sum + calcItemTotalPaise(item.price, item.quantity), 0);
}

/**
 * Calculates GST amount in integer paise using Indian Round-Half-Up standard.
 * @param {number} subtotalPaise
 * @param {number|string} gstPercent
 * @returns {number} paise
 */
function calcGstAmountPaise(subtotalPaise, gstPercent) {
  const pct = parseFloat(gstPercent) || 0;
  if (pct <= 0) return 0;
  // (subtotalPaise * pct) / 100
  return Math.round((subtotalPaise * pct) / 100);
}

/**
 * Computes payment status based on paid and balance in paise.
 * @param {number} paidPaise
 * @param {number} balancePaise
 * @returns {'paid'|'partial'|'unpaid'}
 */
function computePaymentStatusFromPaise(paidPaise, balancePaise) {
  if (balancePaise <= 0 && paidPaise > 0) return 'paid';
  if (balancePaise > 0 && paidPaise > 0) return 'partial';
  return 'unpaid';
}

module.exports = {
  toPaise,
  toRupees,
  toRupeesStr,
  calcItemTotalPaise,
  calcSubtotalPaise,
  calcGstAmountPaise,
  computePaymentStatusFromPaise
};
