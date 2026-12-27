// How text, numbers and dates are written on the pages.
export const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const num = (n) => n.toLocaleString('de-AT');
// The same with a fixed number of decimals.
export const de = (n, digits = 0) => n.toLocaleString('de-AT', { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const dateDe = (d) => new Date(d).toLocaleDateString('de-AT', { timeZone: 'Europe/Vienna' });
