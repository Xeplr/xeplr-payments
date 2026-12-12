// @live-only lib/gateways/payu/index.js when PAYU_TEST_KEY,PAYU_TEST_SALT
//
// PayU's TEST MODE, for real: no money moves. Runs when the settings are set
// (the workspace gate loads them from ~/.xeplr/test-databases.env):
//   PAYU_TEST_KEY, PAYU_TEST_SALT                                  status, UPI intent, refunds
//   PAYU_TEST_CLIENT_ID, PAYU_TEST_CLIENT_SECRET, PAYU_TEST_MERCHANT_ID   payment links
// Skipped, saying which settings would run them, when they are not.
var { test } = require('node:test');
var assert = require('node:assert/strict');
var payments = require('..');

var E = process.env;
var CORE = E.PAYU_TEST_KEY && E.PAYU_TEST_SALT;
var LINKS = CORE && E.PAYU_TEST_CLIENT_ID && E.PAYU_TEST_CLIENT_SECRET && E.PAYU_TEST_MERCHANT_ID;
var skipCore = CORE ? false : 'needs PAYU_TEST_KEY and PAYU_TEST_SALT';
var skipLinks = LINKS ? false : 'needs PAYU_TEST_CLIENT_ID, PAYU_TEST_CLIENT_SECRET and PAYU_TEST_MERCHANT_ID too';

function gw() {
  return payments.gateway('payu', { key: E.PAYU_TEST_KEY, salt: E.PAYU_TEST_SALT, clientId: E.PAYU_TEST_CLIENT_ID, clientSecret: E.PAYU_TEST_CLIENT_SECRET,
    merchantId: E.PAYU_TEST_MERCHANT_ID, returnUrl: 'https://example.com/payu/back', test: true });
}
function orderId() { return 'T' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36); }

test('status of an order PayU never saw: NOT_FOUND', { skip: skipCore }, async function() {
  await assert.rejects(gw().status(orderId()), function(e) { assert.equal(e.code, 'NOT_FOUND', e.message); return true; });
});

test('a refund of a payment PayU never saw: NOT_FOUND, nothing refunded', { skip: skipCore }, async function() {
  await assert.rejects(gw().refund('999999999999', { amount: 100 }), function(e) { assert.ok(e.code === 'NOT_FOUND' || e.code === 'GATEWAY_REFUSED', e.code + ': ' + e.message); return true; });
});

test('a UPI intent: a upi:// address for the customer\'s app, and the order then known to PayU', { skip: skipCore }, async function() {
  var id = orderId();
  var intent = await gw().upiIntent({ amount: 100, orderId: id, description: 'Live test ' + id,
    customer: { name: 'Test Buyer', email: 'buyer@example.com', phone: '9999999999' }, device: { ip: '127.0.0.1', userAgent: 'Mozilla/5.0 (xeplr-payments live test)' } });
  assert.match(intent.upiUrl, /^upi:\/\/pay\?/);
  assert.deepEqual([intent.orderId, intent.status, intent.amount, intent.gateway], [id, 'pending', 100, 'payu']);
  var st = await gw().status(id);
  assert.equal(st.orderId, id);
  assert.ok(['pending', 'failed'].indexOf(st.status) !== -1, 'nobody paid it: ' + st.status);
});

test('a payment link: an https address PayU made, under our link id', { skip: skipLinks }, async function() {
  var id = orderId().slice(0, 25);
  var link = await gw().createLink({ amount: 5000, description: 'Live test link ' + id, linkId: id, expiresAt: new Date(Date.now() + 86400000).toISOString() });
  assert.match(link.url, /^https:\/\//);
  assert.deepEqual([link.linkId, link.status, link.amount], [id, 'active', 5000]);
});

test('payment links with a wrong client secret: refused in PayU\'s words', { skip: skipLinks }, async function() {
  var bad = payments.gateway('payu', { key: E.PAYU_TEST_KEY, salt: E.PAYU_TEST_SALT, clientId: E.PAYU_TEST_CLIENT_ID, clientSecret: 'wrong', merchantId: E.PAYU_TEST_MERCHANT_ID, test: true });
  await assert.rejects(bad.createLink({ amount: 100, description: 'x' }), function(e) { assert.equal(e.code, 'GATEWAY_REFUSED', e.message); return true; });
});

test('checkKeys: the real key and salt are taken; a wrong salt is refused', { skip: skipCore }, async function() {
  var good = await gw().checkKeys();
  assert.equal(good.ok, true, good.message);
  var bad = await payments.gateway('payu', { key: E.PAYU_TEST_KEY, salt: 'wrong-salt', test: true }).checkKeys();
  assert.equal(bad.ok, false, bad.message);
});
