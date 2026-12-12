// The contract itself: what registerGateway refuses, what every call is
// checked for before a gateway runs, and how a gateway answering outside the
// shared shapes is caught. "trial" is a gateway written here to drive the
// wrapper; PayU's own code is tested in payu.test.js and payu.live.test.js.
var { test } = require('node:test');
var assert = require('node:assert/strict');
var p = require('..');

var answers = {};
p.registerGateway({
  name: 'trial', label: 'Trial', settings: [{ name: 'key', required: true }, { name: 'note' }],
  supports: ['status', 'refund', 'refundStatus', 'parseWebhook', 'upiIntent'],
  open: function() {
    var impl = {};
    ['status', 'refund', 'refundStatus', 'parseWebhook', 'upiIntent'].forEach(function(fn) { impl[fn] = async function() { return answers[fn]; }; });
    return impl;
  }
});
var gw = p.gateway('trial', { key: 'k' });
var customer = { name: 'Asha', email: 'asha@example.com', phone: '9876543210' };
var device = { ip: '10.0.0.1', userAgent: 'Mozilla/5.0' };

function code(c) { return function(e) { assert.equal(e.code, c, e.message); return true; }; }

test('opening: an unknown gateway, or a required setting left out, is refused by name', function() {
  assert.throws(function() { p.gateway('nobody', {}); }, function(e) { return e.code === 'INVALID_INPUT' && /payu/.test(e.message); });
  assert.throws(function() { p.gateway('payu', { key: 'k' }); }, function(e) { return e.code === 'INVALID_INPUT' && /Merchant salt/.test(e.message); });
  assert.throws(function() { p.gateway('trial', { key: '  ' }); }, /key/);
  assert.deepEqual(gw.supports, ['status', 'refund', 'refundStatus', 'parseWebhook', 'upiIntent']);
});

test('a function the gateway does not support is NOT_SUPPORTED, not a crash', async function() {
  await assert.rejects(gw.createLink({ amount: 100, description: 'x' }), code('NOT_SUPPORTED'));
});

test('registering: an unknown function, no status or webhook, missing parts, and open() not keeping its word', function() {
  var base = { name: 'x', label: 'X', settings: [], supports: ['status', 'parseWebhook'], open: function() { return {}; } };
  assert.throws(function() { p.registerGateway(null); }, /needs a name/);
  assert.throws(function() { p.registerGateway(Object.assign({}, base, { name: 'Bad Name' })); }, /needs a name/);
  assert.throws(function() { p.registerGateway(Object.assign({}, base, { label: '' })); }, /needs a label/);
  assert.throws(function() { p.registerGateway(Object.assign({}, base, { settings: null })); }, /needs settings/);
  assert.throws(function() { p.registerGateway(Object.assign({}, base, { supports: [] })); }, /which functions/);
  assert.throws(function() { p.registerGateway(Object.assign({}, base, { supports: ['status', 'parseWebhook', 'charge'] })); }, /"charge", which is not in the contract/);
  assert.throws(function() { p.registerGateway(Object.assign({}, base, { supports: ['status'] })); }, /must support status and parseWebhook/);
  assert.throws(function() { p.registerGateway(Object.assign({}, base, { open: null })); }, /needs open/);
  p.registerGateway(base);
  assert.throws(function() { p.gateway('x', {}); }, function(e) { return e.code === 'CONTRACT' && /status\(\) but open\(\) gave none/.test(e.message); });
  assert.equal(p.gatewayOf('x').label, 'X');
  assert.ok(p.gateways().some(function(g) { return g.name === 'payu'; }));
});

test('every input is checked before the gateway runs: money in paise, ids, customer, device', async function() {
  answers.status = { orderId: 'O1', status: 'pending', currency: 'INR' };
  await assert.rejects(gw.status(''), code('INVALID_INPUT'));
  await assert.rejects(gw.status('O 1'), /letters, digits/);
  await assert.rejects(gw.status('X'.repeat(26)), /at most 25/);
  var intent = { amount: 10000, orderId: 'O1', description: 'Order O1', customer: customer, device: device };
  await assert.rejects(gw.upiIntent(Object.assign({}, intent, { amount: 100.5 })), /whole number of paise/);
  await assert.rejects(gw.upiIntent(Object.assign({}, intent, { amount: 0 })), /whole number of paise/);
  await assert.rejects(gw.upiIntent(Object.assign({}, intent, { currency: 'USD' })), /currency must be one of INR/);
  await assert.rejects(gw.upiIntent(Object.assign({}, intent, { description: '' })), /description is required/);
  await assert.rejects(gw.upiIntent(Object.assign({}, intent, { customer: { name: 'A', email: 'nope', phone: '9876543210' } })), /email/);
  await assert.rejects(gw.upiIntent(Object.assign({}, intent, { customer: { name: 'A', email: 'a@b.co', phone: '12' } })), /10 digits/);
  await assert.rejects(gw.upiIntent(Object.assign({}, intent, { customer: { email: 'a@b.co', phone: '9876543210' } })), /customer.name/);
  await assert.rejects(gw.upiIntent(Object.assign({}, intent, { device: { ip: '1.1.1.1' } })), /device.userAgent/);
  await assert.rejects(gw.upiIntent(Object.assign({}, intent, { device: {} })), /device.ip/);
  await assert.rejects(gw.refund('', { amount: 100 }), /paymentId/);
  await assert.rejects(gw.refund('P1', { amount: 100, refundId: 'R'.repeat(24) }), /at most 23/);
  await assert.rejects(gw.refundStatus(''), /refund id/);
  await assert.rejects(gw.parseWebhook({}), /body, headers/);
});

test('link inputs: description, link id, expiry, and who it is sent to', async function() {
  var payu = p.gateway('payu', { key: 'k', salt: 's' });
  var link = { amount: 5000, description: 'Invoice 7' };
  await assert.rejects(payu.createLink(Object.assign({}, link, { description: 'x'.repeat(256) })), /at most 255/);
  await assert.rejects(payu.createLink(Object.assign({}, link, { linkId: 'L'.repeat(26) })), /at most 25/);
  await assert.rejects(payu.createLink(Object.assign({}, link, { expiresAt: 'tomorrow' })), /expiresAt/);
  await assert.rejects(payu.createLink(Object.assign({}, link, { notify: { email: true } })), /customer.name/);
  await assert.rejects(payu.createLink(Object.assign({}, link, { notify: { email: true }, customer: { name: 'A' } })), /customer.email/);
  await assert.rejects(payu.createLink(Object.assign({}, link, { notify: { sms: true }, customer: { name: 'A', email: 'a@b.co' } })), /10 digits/);
  await assert.rejects(payu.createLink(Object.assign({}, link, { customer: { phone: '1' } })), /10 digits/);
});

test('an answer outside the shared shapes is CONTRACT, naming every problem', async function() {
  answers.status = { orderId: 'O1', status: 'captured', currency: 'INR' };
  await assert.rejects(gw.status('O1'), function(e) { return e.code === 'CONTRACT' && /payment.status must be one of pending, paid, failed, not "captured"/.test(e.message); });
  answers.status = { orderId: 'O1', status: 'paid', amount: 1.5, currency: 'USD' };
  await assert.rejects(gw.status('O1'), function(e) { return /needs paymentId/.test(e.message) && /amount must be paise/.test(e.message) && /currency must be INR/.test(e.message); });
  answers.status = null;
  await assert.rejects(gw.status('O1'), /must return a payment object/);
  answers.status = { status: 'pending', currency: 'INR' };
  await assert.rejects(gw.status('O1'), /orderId is missing/);
  answers.status = { orderId: 'O1', paymentId: 'P1', status: 'paid', amount: 10000, currency: 'INR' };
  assert.deepEqual(await gw.status('O1'), { gateway: 'trial', orderId: 'O1', paymentId: 'P1', status: 'paid', amount: 10000, currency: 'INR' });
});

test('intent, refund and event answers are held to their shapes too', async function() {
  var intent = { amount: 10000, orderId: 'O1', description: 'Order O1', customer: customer, device: device };
  answers.upiIntent = { orderId: 'O1', upiUrl: 'https://x', status: 'paid', amount: 0 };
  await assert.rejects(gw.upiIntent(intent), function(e) { return /upi:\/\/pay/.test(e.message) && /status is pending/.test(e.message) && /amount must be paise/.test(e.message); });
  answers.upiIntent = null;
  await assert.rejects(gw.upiIntent(intent), /intent object/);
  answers.upiIntent = { upiUrl: 'upi://pay?pa=x', status: 'pending', amount: 10000 };
  await assert.rejects(gw.upiIntent(intent), /intent.orderId/);
  answers.refund = { status: 'done', amount: -1 };
  await assert.rejects(gw.refund('P1', { amount: 100 }), function(e) { return /gatewayRefundId/.test(e.message) && /not "done"/.test(e.message) && /amount must be paise/.test(e.message); });
  answers.refund = null;
  await assert.rejects(gw.refund('P1', { amount: 100 }), /refund object/);
  answers.refundStatus = { gatewayRefundId: 'R1', status: 'succeeded' };
  assert.equal((await gw.refundStatus('R1')).status, 'succeeded');
  answers.parseWebhook = { type: 'paid', verified: 'yes' };
  await assert.rejects(gw.parseWebhook({ body: {} }), function(e) { return /event.type/.test(e.message) && /verified must say/.test(e.message); });
  answers.parseWebhook = { type: 'payment.paid', verified: true, payment: { orderId: 'O1', status: 'pending', currency: 'INR' } };
  assert.equal((await gw.parseWebhook({ body: {} })).type, 'payment.paid');
  answers.parseWebhook = { type: 'refund.failed', verified: true, refund: { status: 'failed' } };
  await assert.rejects(gw.parseWebhook({ body: {} }), /event.refund.gatewayRefundId/);
  answers.parseWebhook = null;
  await assert.rejects(gw.parseWebhook({ body: {} }), /event object/);
});

test('link answers: id, https address, status, amount, expiry', function() {
  var contract = require('../lib/contract');
  assert.throws(function() { contract.checkAnswer('t', 'createLink', { url: 'http://x', status: 'new', amount: 0, expiresAt: 'soon' }); },
    function(e) { return ['linkId', 'https', 'link.status', 'paise', 'ISO'].every(function(w) { return e.message.indexOf(w) !== -1; }); });
  assert.throws(function() { contract.checkAnswer('t', 'createLink', null); }, /link object/);
  assert.equal(p.ERROR_CODES.length, 8);
  assert.deepEqual(p.EVENT_TYPES.slice(0, 2), ['payment.paid', 'payment.failed']);
});

test('a check answer says ok and what was found', function() {
  var contract = require('../lib/contract');
  assert.throws(function() { contract.checkAnswer('t', 'checkKeys', { ok: 'yes' }); }, function(e) { return /check.ok/.test(e.message) && /check.message/.test(e.message); });
  assert.throws(function() { contract.checkAnswer('t', 'checkKeys', null); }, /check object/);
  assert.deepEqual(contract.checkAnswer('t', 'checkKeys', { ok: true, message: 'fine' }), { ok: true, message: 'fine' });
});
