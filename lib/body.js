// A webhook body, whatever it came as: an object (a parser already ran),
// JSON text, or a form (PayU posts payments as forms, refunds as JSON).
function readBody(body) {
  if (body && typeof body === 'object' && !Buffer.isBuffer(body)) return Array.isArray(body) ? null : body;
  var raw = Buffer.isBuffer(body) ? body.toString('utf8') : (typeof body === 'string' ? body : '');
  if (!raw.trim()) return null;
  try { var j = JSON.parse(raw); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch (e) { /* a form */ }
  var form = {};
  new URLSearchParams(raw).forEach(function(v, k) { form[k] = v; });
  return Object.keys(form).length ? form : null;
}

module.exports = { readBody: readBody };
