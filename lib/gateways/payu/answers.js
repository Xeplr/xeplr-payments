// PAYU ANSWERS — pure: what PayU said, in the contract's shapes. PayU's own
// words (success / failure / pending, captured, userCancelled…) stop here.
var { PaymentError } = require('../../errors');
var { paiseOf, isoOfIst } = require('./money');
var { answerHash, sameHash } = require('./hash');

var G = 'payu';

function refused(message, raw, extra) { return PaymentError('GATEWAY_REFUSED', 'PayU: ' + message, Object.assign({ gateway: G, raw: raw }, extra || {})); }

/** PayU's status (and unmappedstatus) -> pending | paid | failed. Only "success" is paid. */
function paymentStatusOf(status, unmapped) {
  var s = String(status || '').toLowerCase();
  if (s === 'success') return 'paid';
  if (s === 'failure' || s === 'failed') return 'failed';
  var u = String(unmapped || '').toLowerCase();
  if (['usercancelled', 'bounced', 'dropped', 'failed', 'autorefund'].indexOf(u) !== -1) return 'failed';
  return 'pending';
}

function errorOf(t) {
  var m = t.error_Message || t.error_message || '';
  return m && !/^no error$/i.test(m) ? m : null;
}

/** One PayU transaction (verify_payment's, or a posted answer) as a payment. */
function paymentOf(t) {
  var status = paymentStatusOf(t.status, t.unmappedstatus);
  return {
    orderId: String(t.txnid), paymentId: t.mihpayid && t.mihpayid !== 'Not Found' ? String(t.mihpayid) : null, status: status,
    amount: paiseOf(t.amt != null ? t.amt : (t.transaction_amount != null ? t.transaction_amount : t.amount)), currency: 'INR',
    method: t.mode || null, bankReference: t.bank_ref_num || t.bank_ref_no || null, error: status === 'failed' ? errorOf(t) : null, raw: t
  };
}

/** verify_payment's answer for one order. */
function statusOf(body, orderId) {
  var t = body && body.transaction_details && body.transaction_details[orderId];
  if (!t || t.status === 'Not Found' || t.mihpayid === 'Not Found') throw PaymentError('NOT_FOUND', 'PayU knows no payment for order ' + orderId + '.', { gateway: G, raw: body });
  return paymentOf(Object.assign({ txnid: orderId }, t));
}

/** Finds PayU's intent data wherever its answer keeps it (intentURIData). */
function findIntent(x, depth) {
  if (!x || typeof x !== 'object' || depth > 4) return null;
  for (var k in x) {
    if (/^intenturidata$/i.test(k) && typeof x[k] === 'string' && x[k]) return x[k];
    var inner = findIntent(x[k], depth + 1);
    if (inner) return inner;
  }
  return null;
}

/**
 * checkKeys: verify_payment for an order nobody made. PayU answering it is
 * "Not Found" means it took the key and the hash (so the salt); anything
 * else (an invalid key or hash) is PayU's own words for what is wrong.
 */
function keysCheckOf(body, orderId) {
  var t = body && body.transaction_details && body.transaction_details[orderId];
  if (t && (t.status === 'Not Found' || t.mihpayid === 'Not Found')) return { ok: true, message: 'PayU took the merchant key and salt.' };
  var said = body && (body.msg || body.message || body.error_Message);
  return { ok: false, message: 'PayU refused the merchant key or salt' + (said ? ': ' + said : '.') };
}

/** _payment's answer for a UPI intent -> { upiUrl } or GATEWAY_REFUSED. */
function intentOf(body, input) {
  if (!body || typeof body !== 'object') throw refused('the UPI intent answer was not JSON.', body);
  var bad = String(body.status || (body.metaData && body.metaData.txnStatus) || '').toLowerCase();
  var data = findIntent(body, 0);
  if (!data || bad === 'failed' || bad === 'failure' || bad === 'error') {
    throw refused((body.error_Message || body.message || (body.metaData && body.metaData.message) || 'no UPI intent was given') + (body.error ? ' (' + body.error + ')' : ''), body, { gatewayCode: body.error || null });
  }
  var upiUrl = /^upi:\/\//i.test(data) ? data : 'upi://pay?' + data.replace(/^\?/, '');
  var paymentId = body.mihpayid || (body.result && (body.result.paymentId || body.result.mihpayid)) || (body.metaData && body.metaData.referenceId) || null;
  return { orderId: input.orderId, paymentId: paymentId ? String(paymentId) : null, upiUrl: upiUrl, status: 'pending', amount: input.amount, currency: 'INR', raw: body };
}

/** cancel_refund_transaction's answer. Error code 102 is PayU's "queued": a success. */
function refundOf(body, paymentId, input) {
  var ok = body && (String(body.status) === '1' || String(body.error_code) === '102');
  if (!ok) {
    var msg = (body && body.msg) || 'the refund was refused';
    if (/not exist/i.test(msg)) throw PaymentError('NOT_FOUND', 'PayU knows no payment ' + paymentId + '.', { gateway: G, raw: body });
    throw refused(msg, body, { gatewayCode: body && body.error_code != null ? String(body.error_code) : null });
  }
  return { gatewayRefundId: String(body.request_id), paymentId: paymentId, amount: input.amount, status: 'pending', raw: body };
}

/** PayU's refund words -> pending | succeeded | failed. */
function refundStatusWord(s) {
  var w = String(s || '').toLowerCase();
  if (w === 'success' || w === 'succeeded') return 'succeeded';
  if (w === 'failure' || w === 'failed') return 'failed';
  return 'pending';
}

/** check_action_status's answer for one refund request id. */
function refundStatusOf(body, requestId) {
  if (!body || String(body.status) !== '1') throw PaymentError('NOT_FOUND', 'PayU knows no refund ' + requestId + '.', { gateway: G, raw: body });
  var d = body.transaction_details || {};
  var t = d[requestId] || body;
  if (t && typeof t === 'object' && !t.status && !t.refund_status) {
    var keys = Object.keys(t);
    if (keys.length === 1 && typeof t[keys[0]] === 'object') t = t[keys[0]];
  }
  if (typeof t !== 'object') throw PaymentError('NOT_FOUND', 'PayU knows no refund ' + requestId + '.', { gateway: G, raw: body });
  return {
    gatewayRefundId: String(requestId), paymentId: t.mihpayid ? String(t.mihpayid) : null, amount: paiseOf(t.refund_amount != null ? t.refund_amount : t.amt),
    status: refundStatusWord(t.refund_status || t.status), raw: body
  };
}

/** The token call's answer -> { token, expiresAt (ms) }. */
function tokenOf(body) {
  if (!body || !body.access_token) throw refused('payment links sign-in failed: ' + ((body && (body.error_description || body.error)) || 'no token'), body, { gatewayCode: body && body.error || null });
  var lifeS = Number(body.expires_in) || 7200;
  var from = body.created_at ? Number(body.created_at) * 1000 : Date.now();
  return { token: body.access_token, expiresAt: from + lifeS * 1000 };
}

/** The create-link answer (status 0 = made). */
function linkOf(body, input) {
  if (!body || String(body.status) !== '0' || !body.result) throw refused((body && body.message) || 'the payment link was refused', body, { gatewayCode: body && body.errorCode || null });
  var r = body.result;
  return {
    linkId: String(r.invoiceNumber), url: r.paymentLink, amount: paiseOf(r.totalAmount != null ? r.totalAmount : r.subAmount) || input.amount, currency: 'INR',
    status: r.active === false ? 'cancelled' : 'active', expiresAt: isoOfIst(r.expiryDate), raw: body
  };
}

/**
 * A posted payment answer (webhook or return), its hash checked with the
 * salt, or the client secret (payment-link webhooks), or not at all.
 */
function signedPayment(fields, s) {
  var secrets = [s.salt, s.clientSecret].filter(Boolean);
  var ok = secrets.some(function(secret) { return sameHash(answerHash(fields, secret), fields.hash); });
  if (!ok) throw PaymentError('BAD_SIGNATURE', 'PayU: the hash on this payment does not match. Ignore it.', { gateway: G, raw: fields });
  var p = paymentOf(fields);
  return { type: 'payment.' + (p.status === 'paid' ? 'paid' : p.status), verified: true, payment: p, raw: fields };
}

/**
 * A webhook body, already read into an object, as an event. A payment is
 * checked by its hash. A refund or dispute carries none: it comes back
 * verified: false, and index.js asks PayU before trusting a refund.
 */
function eventOf(fields, s) {
  if (fields && String(fields.action || '').toLowerCase() === 'refund') {
    var st = refundStatusWord(fields.status);
    return {
      type: 'refund.' + st, verified: false, raw: fields,
      refund: { gatewayRefundId: String(fields.request_id || ''), paymentId: fields.mihpayid ? String(fields.mihpayid) : null, amount: paiseOf(fields.amt), status: st, orderId: fields.merchantTxnId || null }
    };
  }
  if (fields && String(fields.event || '').toLowerCase() === 'dispute') {
    return { type: 'dispute', verified: false, raw: fields,
      dispute: { id: fields.cb_id || null, paymentId: fields.txn_id ? String(fields.txn_id) : null, amount: paiseOf(fields.cb_amount), status: fields.cb_status || null, reason: fields.reason_code || null, dueDate: fields.due_date || null } };
  }
  if (!fields || !fields.txnid || !fields.hash) throw PaymentError('BAD_SIGNATURE', 'PayU: this call is no payment, refund or dispute PayU sends.', { gateway: G, raw: fields });
  return signedPayment(fields, s);
}

module.exports = { keysCheckOf: keysCheckOf, paymentStatusOf: paymentStatusOf, paymentOf: paymentOf, statusOf: statusOf, intentOf: intentOf, refundOf: refundOf, refundStatusOf: refundStatusOf,
  refundStatusWord: refundStatusWord, tokenOf: tokenOf, linkOf: linkOf, signedPayment: signedPayment, eventOf: eventOf };
