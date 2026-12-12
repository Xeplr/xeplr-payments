// PAYU REQUESTS — pure: the contract's input in, PayU's form or body out.
var crypto = require('crypto');
var { paymentHash, commandHash } = require('./hash');
var { rupees, istText } = require('./money');

var ENDPOINTS = Object.freeze({
  test: { pay: 'https://test.payu.in/_payment', command: 'https://test.payu.in/merchant/postservice.php?form=2',
    token: 'https://uat-accounts.payu.in/oauth/token', links: 'https://uatoneapi.payu.in/payment-links' },
  live: { pay: 'https://secure.payu.in/_payment', command: 'https://info.payu.in/merchant/postservice.php?form=2',
    token: 'https://accounts.payu.in/oauth/token', links: 'https://oneapi.payu.in/payment-links' }
});

/** Test or live addresses; `settings.endpoints` overrides one by one (tests only). */
function endpointsOf(settings) {
  return Object.assign({}, settings.test === true || settings.test === 'true' ? ENDPOINTS.test : ENDPOINTS.live, settings.endpoints || {});
}

/** A short unique id within PayU's limits ("R" + 22 = 23 for a refund token). */
function newId(prefix, length) {
  return (prefix + Date.now().toString(36) + crypto.randomBytes(12).toString('hex')).slice(0, length);
}

/**
 * UPI intent (_payment, server to server): pg UPI, bankcode INTENT, txn_s2s_flow 4.
 * The answer carries the intent link (answers.intentOf). surl/furl are
 * required by PayU even here: the merchant's returnUrl.
 */
function upiIntentForm(i, s) {
  var c = i.customer;
  var f = {
    key: s.key, txnid: i.orderId, amount: rupees(i.amount), productinfo: i.description, firstname: c.name, email: c.email, phone: c.phone,
    pg: 'UPI', bankcode: 'INTENT', txn_s2s_flow: '4', s2s_client_ip: i.device.ip, s2s_device_info: i.device.userAgent,
    surl: i.returnUrl || s.returnUrl, furl: i.returnUrl || s.returnUrl
  };
  if (i.upiApp) f.upiAppName = i.upiApp;
  f.hash = paymentHash(f, s.salt);
  return f;
}

/** A postservice command: verify_payment, cancel_refund_transaction, check_action_status. */
function commandForm(s, command, vars) {
  var f = { key: s.key, command: command };
  Object.keys(vars).forEach(function(k) { if (vars[k] != null) f[k] = String(vars[k]); });
  f.hash = commandHash(s.key, command, f.var1, s.salt);
  return f;
}

function statusForm(orderId, s) { return commandForm(s, 'verify_payment', { var1: orderId }); }

/** A refund: var1 PayU's payment id (mihpayid), var2 our unique token (≤ 23), var3 the amount. */
function refundForm(paymentId, i, s) {
  return commandForm(s, 'cancel_refund_transaction', { var1: paymentId, var2: i.refundId || newId('R', 23), var3: rupees(i.amount), var5: i.notifyUrl || null });
}

function refundStatusForm(requestId, s) { return commandForm(s, 'check_action_status', { var1: requestId }); }

/** The token call for payment links (OAuth client credentials). */
function tokenForm(s) {
  return { client_id: s.clientId, client_secret: s.clientSecret, grant_type: 'client_credentials', scope: 'create_payment_links read_payment_links update_payment_links' };
}

/** A payment link's body. linkId becomes PayU's invoiceNumber (≤ 25). */
function linkBody(i) {
  var notify = i.notify || {};
  var b = {
    subAmount: Number(rupees(i.amount)), description: i.description, source: 'API', invoiceNumber: i.linkId || newId('L', 25),
    viaEmail: Boolean(notify.email), viaSms: Boolean(notify.sms), viaWhatsapp: Boolean(notify.whatsapp)
  };
  if (i.expiresAt) b.expiryDate = istText(i.expiresAt);
  if (i.customer) b.customer = { name: i.customer.name, email: i.customer.email, phone: i.customer.phone };
  if (i.returnUrl) { b.successURL = i.returnUrl; b.failureURL = i.returnUrl; }
  return b;
}

module.exports = { ENDPOINTS: ENDPOINTS, endpointsOf: endpointsOf, newId: newId, upiIntentForm: upiIntentForm, statusForm: statusForm, refundForm: refundForm,
  refundStatusForm: refundStatusForm, tokenForm: tokenForm, linkBody: linkBody };
