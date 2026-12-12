// THE CONTRACT — the single source of truth every gateway answers to.
//
// FUNCTIONS: what an app can call. A gateway declares which it supports and
// must implement exactly those; registerGateway refuses one that does not.
// SHAPES: what every answer looks like, whichever gateway gave it. The
// gateway() wrapper checks every input before a gateway sees it and every
// answer before the app sees it, so a gateway can never leak its own
// vocabulary (PayU's "captured", Razorpay's "authorized") into an app.
//
// MONEY is always an integer in the smallest unit (paise): 10000 = ₹100.00.
// A gateway converts to its own form (PayU: "100.00") inside its own file.
var { PaymentError } = require('./errors');

var PAYMENT_STATUSES = Object.freeze(['pending', 'paid', 'failed']);
var REFUND_STATUSES = Object.freeze(['pending', 'succeeded', 'failed']);
var LINK_STATUSES = Object.freeze(['active', 'paid', 'expired', 'cancelled']);
var EVENT_TYPES = Object.freeze(['payment.paid', 'payment.failed', 'payment.pending', 'refund.succeeded', 'refund.failed', 'refund.pending', 'dispute']);
var CURRENCIES = Object.freeze(['INR']);

/**
 * What an app can call. `input` names the fields checked before the gateway
 * runs; `returns` the shape its answer must have.
 */
var FUNCTIONS = Object.freeze({
  createLink: { returns: 'link', about: 'A payment link the customer pays on the gateway\'s own page: { amount, description, linkId?, customer?, expiresAt?, notify?, returnUrl? }' },
  upiIntent: { returns: 'intent', about: 'A UPI payment for the customer\'s UPI app to open: { amount, orderId, description, customer, device } -> { upiUrl }' },
  status: { returns: 'payment', about: 'Where a payment stands, by the app\'s orderId' },
  refund: { returns: 'refund', about: 'Give money back, all or part: (paymentId, { amount, refundId? })' },
  refundStatus: { returns: 'refund', about: 'Where a refund stands, by the gateway\'s refund id' },
  parseWebhook: { returns: 'event', about: 'A call from the gateway, its signature checked, as one event: ({ body, headers })' },
  checkKeys: { returns: 'check', about: 'Whether the gateway takes these settings, without moving money: -> { ok, message }' }
});

function fail(message) { throw PaymentError('INVALID_INPUT', message); }
function broken(gateway, fn, message) { throw PaymentError('CONTRACT', 'Gateway "' + gateway + '" ' + fn + '(): ' + message, { gateway: gateway }); }

function isText(v, max) { return typeof v === 'string' && v.trim() !== '' && (!max || v.length <= max); }
function isPaise(v) { return Number.isSafeInteger(v) && v > 0; }
function isIso(v) { return typeof v === 'string' && !isNaN(Date.parse(v)); }

// ── inputs ──────────────────────────────────────────────────────────────────

function checkAmount(amount, currency) {
  if (!isPaise(amount)) fail('amount must be a whole number of paise above 0 (₹100.00 is 10000), not ' + JSON.stringify(amount) + '.');
  if (currency != null && CURRENCIES.indexOf(currency) === -1) fail('currency must be one of ' + CURRENCIES.join(', ') + '.');
}

function checkId(name, v, max) {
  if (!isText(v)) fail(name + ' is required.');
  if (max && v.length > max) fail(name + ' must be at most ' + max + ' characters.');
  if (!/^[A-Za-z0-9_\-]+$/.test(v)) fail(name + ' may hold only letters, digits, - and _.');
}

function checkCustomer(c, need) {
  c = c || {};
  if (need.name && !isText(c.name)) fail('customer.name is required.');
  if (need.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email || '')) fail('customer.email must be an email address.');
  if (need.phone && !/^[0-9]{10}$/.test(c.phone || '')) fail('customer.phone must be 10 digits.');
  if (c.email != null && c.email !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email)) fail('customer.email must be an email address.');
  if (c.phone != null && c.phone !== '' && !/^[0-9]{10}$/.test(c.phone)) fail('customer.phone must be 10 digits.');
}

var INPUTS = {
  createLink: function(a) {
    var i = a[0] || {};
    checkAmount(i.amount, i.currency);
    if (!isText(i.description, 255)) fail('description is required, at most 255 characters.');
    if (i.linkId != null) checkId('linkId', i.linkId, 25);
    if (i.expiresAt != null && !isIso(i.expiresAt)) fail('expiresAt must be a date and time.');
    var notify = i.notify || {};
    checkCustomer(i.customer, { email: notify.email, phone: notify.sms || notify.whatsapp, name: notify.email || notify.sms || notify.whatsapp });
  },
  upiIntent: function(a) {
    var i = a[0] || {};
    checkAmount(i.amount, i.currency);
    checkId('orderId', i.orderId, 25);
    if (!isText(i.description, 100)) fail('description is required, at most 100 characters.');
    checkCustomer(i.customer, { name: true, email: true, phone: true });
    var d = i.device || {};
    if (!isText(d.ip)) fail('device.ip (the customer\'s IP address) is required: UPI by API is refused without it.');
    if (!isText(d.userAgent)) fail('device.userAgent (the customer\'s browser or app) is required: UPI by API is refused without it.');
  },
  status: function(a) { checkId('orderId', a[0], 25); },
  refund: function(a) {
    if (!isText(a[0])) fail('paymentId (the gateway\'s payment id, from status()) is required.');
    var i = a[1] || {};
    checkAmount(i.amount);
    if (i.refundId != null) checkId('refundId', i.refundId, 23);
  },
  refundStatus: function(a) { if (!isText(a[0])) fail('the gateway\'s refund id (from refund()) is required.'); },
  parseWebhook: function(a) { if (!a[0] || typeof a[0] !== 'object' || a[0].body == null) fail('parseWebhook needs { body, headers }.'); },
  checkKeys: function() {}
};

// ── answers ─────────────────────────────────────────────────────────────────

function oneOf(v, list) { return list.indexOf(v) !== -1; }

var SHAPES = {
  payment: function(p, say) {
    if (!p || typeof p !== 'object') return say('must return a payment object');
    if (!isText(p.orderId)) say('payment.orderId is missing');
    if (!oneOf(p.status, PAYMENT_STATUSES)) say('payment.status must be one of ' + PAYMENT_STATUSES.join(', ') + ', not ' + JSON.stringify(p.status));
    if (p.status === 'paid' && !isText(p.paymentId)) say('a paid payment needs paymentId');
    if (p.amount != null && !isPaise(p.amount)) say('payment.amount must be paise');
    if (p.currency !== 'INR') say('payment.currency must be INR');
  },
  intent: function(x, say) {
    if (!x || typeof x !== 'object') return say('must return an intent object');
    if (!isText(x.orderId)) say('intent.orderId is missing');
    if (!/^upi:\/\/pay\?/.test(x.upiUrl || '')) say('intent.upiUrl must start with upi://pay?');
    if (x.status !== 'pending') say('a new intent\'s status is pending');
    if (!isPaise(x.amount)) say('intent.amount must be paise');
  },
  link: function(l, say) {
    if (!l || typeof l !== 'object') return say('must return a link object');
    if (!isText(l.linkId)) say('link.linkId is missing');
    if (!/^https:\/\//.test(l.url || '')) say('link.url must be an https address');
    if (!oneOf(l.status, LINK_STATUSES)) say('link.status must be one of ' + LINK_STATUSES.join(', '));
    if (!isPaise(l.amount)) say('link.amount must be paise');
    if (l.expiresAt != null && !isIso(l.expiresAt)) say('link.expiresAt must be ISO');
  },
  refund: function(r, say) {
    if (!r || typeof r !== 'object') return say('must return a refund object');
    if (!isText(r.gatewayRefundId)) say('refund.gatewayRefundId is missing');
    if (!oneOf(r.status, REFUND_STATUSES)) say('refund.status must be one of ' + REFUND_STATUSES.join(', ') + ', not ' + JSON.stringify(r.status));
    if (r.amount != null && !isPaise(r.amount)) say('refund.amount must be paise');
  },
  check: function(c, say) {
    if (!c || typeof c !== 'object') return say('must return a check object');
    if (typeof c.ok !== 'boolean') say('check.ok must be true or false');
    if (!isText(c.message)) say('check.message must say what was found');
  },
  event: function(e, say) {
    if (!e || typeof e !== 'object') return say('must return an event object');
    if (!oneOf(e.type, EVENT_TYPES)) say('event.type must be one of ' + EVENT_TYPES.join(', ') + ', not ' + JSON.stringify(e.type));
    if (typeof e.verified !== 'boolean') say('event.verified must say whether its signature was checked');
    if (/^payment\./.test(e.type)) SHAPES.payment(e.payment, function(m) { say('event.' + m); });
    if (/^refund\./.test(e.type)) SHAPES.refund(e.refund, function(m) { say('event.' + m); });
  }
};

/** Checks an app's call to `fn` before any gateway sees it. */
function checkInput(fn, args) { INPUTS[fn](args); }

/** Checks a gateway's answer from `fn`; throws CONTRACT naming every problem. */
function checkAnswer(gateway, fn, answer) {
  var problems = [];
  SHAPES[FUNCTIONS[fn].returns](answer, function(m) { problems.push(m); });
  if (problems.length) broken(gateway, fn, problems.join('; '));
  return answer;
}

module.exports = {
  FUNCTIONS: FUNCTIONS, PAYMENT_STATUSES: PAYMENT_STATUSES, REFUND_STATUSES: REFUND_STATUSES, LINK_STATUSES: LINK_STATUSES,
  EVENT_TYPES: EVENT_TYPES, CURRENCIES: CURRENCIES, checkInput: checkInput, checkAnswer: checkAnswer
};
