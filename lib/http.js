// The one way a gateway file calls its gateway: fetch with a time limit and
// the caller's stop signal, answers read as JSON when they are JSON. Never
// retries: a repeated refund or payment is money moved twice. A gateway
// answering 5xx, or not at all, is GATEWAY_UNREACHABLE.
var { PaymentError } = require('./errors');

var DEFAULT_TIMEOUT_MS = 30000;

/**
 * @param {string} url
 * @param {{ method?: string, form?: object, json?: object, headers?: object, signal?: AbortSignal, timeoutMs?: number, gateway: string }} o
 * @returns {Promise<{ status: number, body: any, text: string }>}
 */
async function request(url, o) {
  var headers = Object.assign({ accept: 'application/json' }, o.headers || {});
  var body;
  if (o.form) { body = new URLSearchParams(o.form).toString(); headers['content-type'] = 'application/x-www-form-urlencoded'; }
  if (o.json) { body = JSON.stringify(o.json); headers['content-type'] = 'application/json'; }
  var timeout = AbortSignal.timeout(o.timeoutMs || DEFAULT_TIMEOUT_MS);
  var signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout;
  var res;
  try {
    res = await fetch(url, { method: o.method || (body ? 'POST' : 'GET'), headers: headers, body: body, signal: signal });
  } catch (err) {
    if (o.signal && o.signal.aborted) throw PaymentError('STOPPED', 'Stopped before ' + o.gateway + ' answered.', { gateway: o.gateway });
    var timedOut = timeout.aborted;
    throw PaymentError('GATEWAY_UNREACHABLE', o.gateway + (timedOut ? ' did not answer in time.' : ' could not be reached: ' + ((err.cause && (err.cause.code || err.cause.message)) || err.message)), { gateway: o.gateway });
  }
  var text = await res.text();
  var parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch (e) { parsed = null; }
  if (res.status >= 500) throw PaymentError('GATEWAY_UNREACHABLE', o.gateway + ' answered ' + res.status + '.', { gateway: o.gateway, httpStatus: res.status, raw: parsed || text });
  return { status: res.status, body: parsed, text: text };
}

module.exports = { request: request, DEFAULT_TIMEOUT_MS: DEFAULT_TIMEOUT_MS };
