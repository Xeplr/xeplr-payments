// Paise <-> PayU's rupees, and India time for PayU's dates.

/** 10000 -> "100.00" */
function rupees(paise) { return (paise / 100).toFixed(2); }

/** "100.00", "100", 100.5 -> 10050; anything else -> null */
function paiseOf(r) {
  var n = typeof r === 'number' ? r : parseFloat(String(r == null ? '' : r).replace(/,/g, ''));
  return isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

/** An ISO time -> PayU's "YYYY-MM-DD HH:mm:ss", India time. */
function istText(iso) {
  var d = new Date(Date.parse(iso) + 330 * 60000);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

/** PayU's "YYYY-MM-DD HH:mm:ss" (India time) -> ISO; else null. */
function isoOfIst(text) {
  var m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(String(text || ''));
  return m ? new Date(m[1] + 'T' + m[2] + '+05:30').toISOString() : null;
}

module.exports = { rupees: rupees, paiseOf: paiseOf, istText: istText, isoOfIst: isoOfIst };
