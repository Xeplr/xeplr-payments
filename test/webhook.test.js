// The webhook on a real Express server with PayU's own parsing: a signed
// payment is 200 then received; a forged one 401; a refund PayU cannot be
// asked about 503 (PayU sends it again); junk 400. Never a value logged.
var { test, before, after } = require('node:test');
var assert = require('node:assert/strict');
var express = require('express');
var payments = require('..');
var hash = require('../lib/gateways/payu/hash');

var S = { key: 'gtKFFx', salt: 'eCwWELxi', test: true, endpoints: { command: 'http://127.0.0.1:1/postservice' } };
var state = { received: [], logged: [], fail: false };
var server, base;

before(async function() {
  var log = { info: function(l) { state.logged.push(l); }, warn: function(l) { state.logged.push(l); } };
  var gw = payments.gateway('payu', S);
  var app = express();
  app.post('/payu', express.text({ type: function() { return true; } }), payments.createWebhook({ gateway: gw, log: log, label: 'payu',
    receive: function(e) { if (state.fail) throw new Error('database down'); state.received.push(e); } }));
  app.post('/parsed', express.urlencoded({ extended: false }), payments.createWebhook({ gateway: gw, log: log, receive: function(e) { state.received.push(e); } }));
  await new Promise(function(r) { server = app.listen(0, '127.0.0.1', r); });
  base = 'http://127.0.0.1:' + server.address().port;
});
after(function() { server.close(); });

var PAID = { key: 'gtKFFx', txnid: 'O1', amount: '100.00', productinfo: 'Order O1', firstname: 'Asha', email: 'asha@example.com', status: 'success', mihpayid: '403993715521', mode: 'UPI' };
function form(f) { return new URLSearchParams(f).toString(); }
function post(path, body, type) {
  return fetch(base + path, { method: 'POST', headers: { 'content-type': type || 'application/x-www-form-urlencoded' }, body: body })
    .then(async function(r) { return { status: r.status, body: await r.json() }; });
}
function settle() { return new Promise(function(r) { setTimeout(r, 30); }); }

test('a signed payment: 200, then received as payment.paid; with a parser in front too', async function() {
  state.received = [];
  var signed = Object.assign({}, PAID, { hash: hash.answerHash(PAID, S.salt) });
  assert.deepEqual(await post('/payu', form(signed)), { status: 200, body: { ok: true } });
  assert.equal((await post('/parsed', form(signed))).status, 200);
  await settle();
  assert.deepEqual(state.received.map(function(e) { return [e.type, e.verified, e.gateway, e.payment.amount]; }), [['payment.paid', true, 'payu', 10000], ['payment.paid', true, 'payu', 10000]]);
});

test('a forged payment is 401 and never received; junk is 401 too', async function() {
  state.received = [];
  var forged = Object.assign({}, PAID, { hash: hash.answerHash(PAID, S.salt), amount: '1.00' });
  var r = await post('/payu', form(forged));
  assert.equal(r.status, 401);
  assert.match(r.body.error, /does not match/);
  assert.equal((await post('/payu', 'hello=1')).status, 401);
  await settle();
  assert.equal(state.received.length, 0);
});

test('a refund is confirmed with PayU before it is trusted: PayU unreachable is 503, so PayU sends it again', async function() {
  state.received = [];
  var r = await post('/payu', JSON.stringify({ action: 'refund', request_id: '7800456', status: 'success', amt: '50.00' }), 'application/json');
  assert.equal(r.status, 503);
  await settle();
  assert.equal(state.received.length, 0);
});

test('a failure after the 200 is logged, never thrown; the log names fields, never values', async function() {
  state.logged = [];
  state.fail = true;
  var signed = Object.assign({}, PAID, { hash: hash.answerHash(PAID, S.salt) });
  assert.equal((await post('/payu', form(signed))).status, 200);
  await settle();
  state.fail = false;
  assert.ok(state.logged.some(function(l) { return /\[payu\] receiving an event failed: database down/.test(l); }));
  var hit = state.logged.find(function(l) { return /\[payu\] hit/.test(l); });
  assert.match(hit, /"fields":\["key","txnid"/);
  assert.ok(state.logged.every(function(l) { return l.indexOf('asha@example.com') === -1 && l.indexOf(S.salt) === -1; }));
});

test('createWebhook needs an opened gateway and receive; a call parseWebhook refuses as input is 400', async function() {
  assert.throws(function() { payments.createWebhook({}); }, /needs gateway/);
  assert.throws(function() { payments.createWebhook({ gateway: payments.gateway('payu', S) }); }, /needs receive/);
  var res = { code: 0, status: function(c) { res.code = c; return res; }, json: function() { return res; } };
  var lines = [];
  var h = payments.createWebhook({ gateway: payments.gateway('payu', S), receive: function() {}, log: { info: function(l) { lines.push(l); }, warn: function() {} } });
  await h({ body: null, ip: '1', headers: {}, get: function() { return undefined; } }, res);
  assert.equal(res.code, 400, 'no body at all');
  assert.match(lines[0], /^\[payments\] hit .*"fields":null/);
});
