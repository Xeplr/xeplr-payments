// The app's payment options on a REAL Postgres (a throwaway database, dropped
// after) through the REAL routes on Express: keys saved per mode, secrets
// sealed and never sent back, going live only with live keys, one default
// that is always on, Test asking the gateway, open() refusing in words, and
// the catalog matching the router. PG_HOST/PG_PORT/PG_USER/PG_PASSWORD when
// set (CI); else this machine's own Postgres as its user.
var { test, before, after } = require('node:test');
var assert = require('node:assert/strict');
var os = require('os');
var crypto = require('crypto');
var express = require('express');
var knexLib = require('knex');
var fs = require('fs');
var path = require('path');
var db = require('@xeplr/db');
var payments = require('..');
var options = require('../options');

var PG = process.env.PG_HOST
  ? { host: process.env.PG_HOST, port: Number(process.env.PG_PORT || 5432), user: process.env.PG_USER, password: process.env.PG_PASSWORD || '' }
  : { user: os.userInfo().username };
var DB = 'xeplr_payments_test_' + process.pid;
var knex, server, base;
var asked = [];
var SALT = 'salt-' + crypto.randomBytes(8).toString('hex');

// A second gateway, so the default can move between two; its checkKeys says
// whether the key it was given is "good".
payments.registerGateway({
  name: 'trial', label: 'Trial Pay', settings: [{ name: 'apiKey', label: 'API key', required: true }, { name: 'apiSecret', label: 'API secret', secret: true, required: true }, { name: 'test', kind: 'mode' }],
  supports: ['status', 'parseWebhook', 'checkKeys'],
  open: function(s) {
    return {
      status: async function(id) { return { orderId: id, status: 'pending', currency: 'INR' }; },
      parseWebhook: async function() { return { type: 'payment.pending', verified: true, payment: { orderId: 'x', status: 'pending', currency: 'INR' } }; },
      checkKeys: async function() { return s.apiKey === 'good' ? { ok: true, message: 'Trial took the keys (' + (s.test ? 'test' : 'live') + ').' } : { ok: false, message: 'Trial refused the API key.' }; }
    };
  }
});

before(async function() {
  var admin = knexLib({ client: 'pg', connection: Object.assign({ database: 'postgres' }, PG) });
  await admin.raw('CREATE DATABASE ??', [DB]);
  await admin.destroy();
  knex = knexLib({ client: 'pg', connection: Object.assign({ database: DB }, PG) });
  for (var f of fs.readdirSync(options.migrationsDir).sort()) await knex.raw(fs.readFileSync(path.join(options.migrationsDir, f), 'utf8'));
  db.bindModels(knex);
  process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
  var app = express();
  app.use(express.json());
  app.use('/api/payments', options.router({ requireApi: function(name) { return function(req, res, next) { asked.push(name); next(); }; } }));
  app.use(function(err, req, res, next) { res.status(err.status || 500).json({ message: err.message, code: err.code }); });
  await new Promise(function(r) { server = app.listen(0, '127.0.0.1', r); });
  base = 'http://127.0.0.1:' + server.address().port + '/api/payments';
});

after(async function() {
  if (server) server.close();
  if (knex) await knex.destroy();
  var admin = knexLib({ client: 'pg', connection: Object.assign({ database: 'postgres' }, PG) });
  await admin.raw('DROP DATABASE IF EXISTS ??', [DB]);
  await admin.destroy();
});

function call(method, p, body) {
  return fetch(base + p, { method: method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    .then(async function(r) { var text = await r.text(); return { status: r.status, text: text, body: text ? JSON.parse(text) : null }; });
}
function of(list, name) { return list.find(function(g) { return g.gateway === name; }); }

test('every gateway is listed, off, with its own fields and what is missing in each mode', async function() {
  var r = await call('GET', '/options');
  assert.equal(r.status, 200);
  var payu = of(r.body.dataArray, 'payu');
  assert.deepEqual([payu.label, payu.enabled, payu.isDefault, payu.mode], ['PayU', false, false, 'test']);
  assert.deepEqual(payu.fields.map(function(f) { return f.name; }), ['key', 'salt', 'returnUrl', 'clientId', 'clientSecret', 'merchantId'], 'the mode is not a field');
  assert.deepEqual(payu.fields[1], { name: 'salt', label: 'Merchant salt', secret: true, required: true, group: 'Payments, UPI and refunds', help: null });
  assert.deepEqual(payu.keys.test, { values: {}, secretsSet: [], missing: ['key', 'salt'], checked: null });
  assert.ok(of(r.body.dataArray, 'trial'));
});

test('keys saved per mode: plain values shown, secrets sealed and never sent back', async function() {
  var r = await call('PATCH', '/options/payu', { keys: { test: { key: 'gtKFFx', salt: SALT, returnUrl: 'https://shop.example/back' } } });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.body.keys.test.values, { key: 'gtKFFx', returnUrl: 'https://shop.example/back' });
  assert.deepEqual([r.body.keys.test.secretsSet, r.body.keys.test.missing, r.body.keys.live.missing], [['salt'], [], ['key', 'salt']]);
  assert.equal(r.text.indexOf(SALT), -1, 'the salt is not in the answer');
  assert.equal((await call('GET', '/options')).text.indexOf(SALT), -1, 'nor in the list');
  var row = await knex('payment_options').where({ gateway: 'payu' }).first();
  assert.ok(row.secretsTest && row.secretsTest.indexOf(SALT) === -1 && JSON.stringify(row.valuesTest).indexOf(SALT) === -1, 'sealed in the database');
});

test('an empty secret keeps the saved one; an empty plain value clears it', async function() {
  var r = await call('PATCH', '/options/payu', { keys: { test: { salt: '', returnUrl: '' } } });
  assert.deepEqual([r.body.keys.test.secretsSet, r.body.keys.test.values], [['salt'], { key: 'gtKFFx' }]);
  var gw = await options.open('payu').catch(function(e) { return e; });
  assert.match(gw.message, /PayU is off/);
});

test('turned on, the first gateway becomes the default; open() then gives it, in its mode', async function() {
  var r = await call('PATCH', '/options/payu', { enabled: true });
  assert.deepEqual([r.body.enabled, r.body.isDefault], [true, true]);
  var gw = await options.open();
  assert.deepEqual([gw.name, gw.mode, gw.supports.indexOf('upiIntent') !== -1], ['payu', 'test', true]);
  assert.equal((await options.open('payu')).name, 'payu');
});

test('going live needs every required live key; with them it goes', async function() {
  var r = await call('PATCH', '/options/payu', { mode: 'live' });
  assert.deepEqual([r.status, r.body.code], [400, 'PAYMENT_LIVE_KEYS_MISSING']);
  assert.match(r.body.message, /Enter PayU's live Merchant key, Merchant salt before switching it to live/);
  r = await call('PATCH', '/options/payu', { keys: { live: { key: 'LIVEKEY', salt: 'live-salt' } }, mode: 'live' });
  assert.deepEqual([r.status, r.body.mode, r.body.keys.live.values.key, r.body.keys.test.values.key], [200, 'live', 'LIVEKEY', 'gtKFFx'], 'test keys kept beside');
  assert.equal((await options.open()).mode, 'live');
  await call('PATCH', '/options/payu', { mode: 'test' });
});

test('one default, always on: made default moves it; turning it off hands it on', async function() {
  await call('PATCH', '/options/trial', { keys: { test: { apiKey: 'good', apiSecret: 's' } }, enabled: true });
  var list = (await call('GET', '/options')).body.dataArray;
  assert.deepEqual([of(list, 'payu').isDefault, of(list, 'trial').isDefault], [true, false], 'a second one turned on is not the default');
  await call('PATCH', '/options/trial', { isDefault: true });
  list = (await call('GET', '/options')).body.dataArray;
  assert.deepEqual([of(list, 'payu').isDefault, of(list, 'trial').isDefault], [false, true]);
  assert.equal((await options.open()).name, 'trial');
  await call('PATCH', '/options/trial', { enabled: false });
  list = (await call('GET', '/options')).body.dataArray;
  assert.deepEqual([of(list, 'payu').isDefault, of(list, 'trial').isDefault, of(list, 'trial').enabled], [true, false, false], 'handed to the one still on');
  var off = await call('PATCH', '/options/trial', { isDefault: true });
  assert.equal(off.status, 400);
  assert.match(off.body.message, /Turn Trial Pay on before making it the default/);
  await assert.rejects(options.open('trial'), /Trial Pay is off/);
});

test('turning off the only gateway on leaves no default; open() says so', async function() {
  await call('PATCH', '/options/payu', { enabled: false });
  var list = (await call('GET', '/options')).body.dataArray;
  assert.equal(list.some(function(g) { return g.isDefault; }), false);
  await assert.rejects(options.open(), function(e) { return e.code === 'INVALID_INPUT' && /No payment gateway is on/.test(e.message); });
  await call('PATCH', '/options/payu', { enabled: true });
});

test('Test asks the gateway: missing keys named, unsaved keys tried, a saved test kept', async function() {
  var r = await call('POST', '/options/trial/test', { mode: 'live' });
  assert.deepEqual(r.body, { ok: false, message: 'Enter API key, API secret first.' });
  r = await call('POST', '/options/trial/test', { mode: 'test', keys: { apiKey: 'bad', apiSecret: '' } });
  assert.deepEqual(r.body, { ok: false, message: 'Trial refused the API key.' }, 'typed but unsaved; the empty secret is the saved one');
  var row = await knex('payment_options').where({ gateway: 'trial' }).first();
  assert.equal(row.checkedTest, null, 'an unsaved try is not kept');
  r = await call('POST', '/options/trial/test', { mode: 'test' });
  assert.deepEqual(r.body, { ok: true, message: 'Trial took the keys (test).' });
  var checked = of((await call('GET', '/options')).body.dataArray, 'trial').keys.test.checked;
  assert.deepEqual([checked.ok, checked.message, isNaN(Date.parse(checked.at))], [true, 'Trial took the keys (test).', false]);
  await call('PATCH', '/options/trial', { keys: { test: { apiKey: 'good' } } });
  assert.equal(of((await call('GET', '/options')).body.dataArray, 'trial').keys.test.checked, null, 'changed keys forget the old test');
});

test('refused: an unknown gateway, setting, mode or shape', async function() {
  assert.equal((await call('PATCH', '/options/nopay', {})).status, 404);
  assert.equal((await call('POST', '/options/nopay/test', {})).status, 404);
  var r = await call('PATCH', '/options/payu', { keys: { test: { pin: '1' } } });
  assert.deepEqual([r.status, r.body.message], [400, 'PayU has no setting "pin".']);
  assert.equal((await call('PATCH', '/options/payu', { mode: 'prod' })).status, 400);
  assert.equal((await call('POST', '/options/payu/test', { mode: 'prod' })).status, 400);
  assert.equal((await call('PATCH', '/options/payu', { keys: [] })).status, 400);
  assert.equal((await call('PATCH', '/options/payu', { keys: { test: 'x' } })).status, 400);
  assert.equal((await call('PATCH', '/options/payu', { keys: { test: { key: { a: 1 } } } })).status, 400);
  assert.equal((await call('PATCH', '/options/payu', { keys: { test: { key: 'x'.repeat(2001) } } })).status, 400);
});

test('open() refuses a gateway whose keys for its mode are not all there', async function() {
  await call('PATCH', '/options/trial', { enabled: true, keys: { test: { apiKey: '' } } });
  await assert.rejects(options.open('trial'), /Trial Pay's test keys are not all entered \(apiKey\)/);
  await assert.rejects(options.open('nopay'), function(e) { return e.status === 404; });
});

test('every route asks for its permission by name, and the catalog lists exactly the router\'s routes', function() {
  assert.ok(['List payment options', 'Save payment options', 'Test payment keys'].every(function(n) { return asked.indexOf(n) !== -1; }));
  var r = options.router({ requireApi: function() { return function(req, res, next) { next(); }; } });
  var served = r.stack.map(function(l) { return Object.keys(l.route.methods)[0].toUpperCase() + ' ' + l.route.path; }).sort();
  assert.deepEqual(served, options.catalog.routes.map(function(c) { return c.method + ' ' + c.path; }).sort());
  assert.throws(function() { options.router({}); }, /pass \{ requireApi \}/);
  assert.deepEqual(options.requiredEnv, ['ENCRYPTION_KEY']);
});

test('a save is audited by gateway, worked or not, never with a key', async function() {
  var seen = [];
  var app = express();
  app.use(express.json());
  app.use(options.router({ requireApi: function() { return function(req, res, next) { next(); }; }, audit: function(e) { seen.push(e); } }));
  app.use(function(err, req, res, next) { res.status(err.status || 500).json({ message: err.message }); });
  var s = await new Promise(function(r) { var x = app.listen(0, '127.0.0.1', function() { r(x); }); });
  var at = 'http://127.0.0.1:' + s.address().port;
  await fetch(at + '/options/payu', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ keys: { test: { salt: SALT } } }) });
  await fetch(at + '/options/payu', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'nope' }) });
  s.close();
  assert.deepEqual(seen.map(function(e) { return [e.action, e.gateway, e.ok]; }), [['save', 'payu', true], ['save', 'payu', false]]);
  assert.equal(JSON.stringify(seen).indexOf(SALT), -1);
});

test('without ENCRYPTION_KEY a secret is refused, not stored in the open', async function() {
  var k = process.env.ENCRYPTION_KEY;
  delete process.env.ENCRYPTION_KEY;
  try {
    var r = await call('PATCH', '/options/payu', { keys: { live: { salt: 'x' } } });
    assert.equal(r.status, 500);
    assert.match(r.body.message, /ENCRYPTION_KEY is required/);
  } finally { process.env.ENCRYPTION_KEY = k; }
});

test('the webhook address: checked with the keys saved NOW, so Test → Live counts at once; a test payment never lands in live', async function() {
  var hash = require('../lib/gateways/payu/hash');
  var got = [];
  var quiet = { info: function() {}, warn: function() {} };
  var app = express();
  app.use(options.webhooks({ receive: function(e) { got.push(e); }, log: quiet }));
  var s = await new Promise(function(r) { var x = app.listen(0, '127.0.0.1', function() { r(x); }); });
  var at = 'http://127.0.0.1:' + s.address().port;
  function post(name, fields) {
    return fetch(at + '/' + name + '/webhook', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() }).then(function(r) { return r.status; });
  }
  function paid(txnid, salt) {
    var f = { key: 'whKey1', txnid: txnid, amount: '100.00', productinfo: 'Order ' + txnid, firstname: 'Asha', email: 'asha@example.com', status: 'success', mihpayid: '4039' + txnid.length, mode: 'UPI' };
    return Object.assign(f, { hash: hash.answerHash(f, salt) });
  }
  var testSalt = 'wh-test-' + crypto.randomBytes(4).toString('hex');
  var liveSalt = 'wh-live-' + crypto.randomBytes(4).toString('hex');
  try {
    assert.equal(await post('nopay', paid('W0', testSalt)), 404, 'no such gateway');
    await call('PATCH', '/options/payu', { mode: 'test', keys: { test: { key: '', salt: '' } } });
    await knex('payment_options').where({ gateway: 'payu' }).update({ secretsTest: null, saltTest: null });
    assert.equal(await post('payu', paid('W1', testSalt)), 503, 'keys not entered: the gateway sends it again later');

    await call('PATCH', '/options/payu', { enabled: true, keys: { test: { key: 'whKey1', salt: testSalt }, live: { key: 'whKey1', salt: liveSalt } } });
    assert.equal(await post('payu', paid('W2', testSalt)), 200, 'a payment signed with the test salt, in test');
    assert.equal(await post('payu', paid('W3', liveSalt)), 401, 'the live salt is not used in test');

    assert.equal((await call('PATCH', '/options/payu', { mode: 'live' })).status, 200);
    assert.equal(await post('payu', paid('W4', liveSalt)), 200, 'switched to live: the next call uses the live salt, no restart');
    assert.equal(await post('payu', paid('W5', testSalt)), 401, 'a test payment after going live is refused');

    await new Promise(function(r) { setImmediate(r); });
    assert.deepEqual(got.map(function(e) { return [e.type, e.mode, e.gateway, e.payment.orderId]; }), [['payment.paid', 'test', 'payu', 'W2'], ['payment.paid', 'live', 'payu', 'W4']]);

    await call('PATCH', '/options/payu', { enabled: false });
    assert.equal(await post('payu', paid('W6', liveSalt)), 200, 'turned off: a payment begun before still lands');
  } finally { s.close(); await call('PATCH', '/options/payu', { mode: 'test' }); }
});

test('options.webhooks needs receive; its catalog lists exactly its route, public', function() {
  assert.throws(function() { options.webhooks({}); }, /pass \{ receive\(event\) \}/);
  var r = options.webhooks({ receive: function() {} });
  var served = r.stack.map(function(l) { return Object.keys(l.route.methods)[0].toUpperCase() + ' ' + l.route.path; });
  assert.deepEqual(served, options.webhooksCatalog.routes.map(function(c) { return c.method + ' ' + c.path; }));
  assert.equal(options.webhooksCatalog.routes[0].public, true);
  var sql = fs.readFileSync(path.join(options.authMigrationsDir, 'payments_0002_webhooks.sql'), 'utf8');
  assert.match(sql, /'Payment webhook', 'payments:webhook', true/);
});
