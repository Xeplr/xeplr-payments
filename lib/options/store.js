// THE APP'S PAYMENT OPTIONS — which gateways are on, the default, test or
// live, and each mode's keys. One row per gateway in "payment_options", for
// the whole app (multiTenant false: not per company).
//
// What a gateway asks for is its own `settings` list (lib/gateways/<name>):
// the form is drawn from it, every save is checked against it, and nothing
// else is ever stored. Secrets are sealed with ENCRYPTION_KEY and never leave
// this file: shown() names which are set (secretsSet), never their values.
var { generateId } = require('@xeplr/utils');
var { encryptSplit, decryptSplit } = require('@xeplr/utils/isomorphic/crypto');
var { BaseModel } = require('@xeplr/db');
var { gateway: openGateway } = require('../gateway');
var { gateways, gatewayOf } = require('../gateways');
var { PaymentError } = require('../errors');

class PaymentOption extends BaseModel {
  static get tableName() { return 'payment_options'; }
  static get multiTenant() { return false; }
  static get jsonSchema() { return BaseModel.schema({ required: ['gateway'] }); }
}

var MODES = ['test', 'live'];
var MAX_VALUE = 2000;

function refuse(message, status, code) {
  var e = new Error(message);
  e.status = status || 400;
  e.code = code || 'PAYMENT_OPTION_INVALID';
  return e;
}

function key() {
  var k = process.env.ENCRYPTION_KEY;
  if (!k) throw new Error('@xeplr/payments: ENCRYPTION_KEY is required: payment keys are sealed with it');
  return k;
}

function cap(mode) { return mode === 'live' ? 'Live' : 'Test'; }

/** The fields a person fills in: the gateway's settings, minus the mode. */
function fieldsOf(def) {
  return def.settings.filter(function(f) { return f.kind !== 'mode'; }).map(function(f) {
    return { name: f.name, label: f.label || f.name, secret: Boolean(f.secret), required: Boolean(f.required), group: f.group || null, help: f.help || null };
  });
}

function defOf(name) {
  var def = gatewayOf(name);
  if (!def) throw refuse('There is no payment gateway "' + name + '".', 404, 'PAYMENT_GATEWAY_UNKNOWN');
  return def;
}

async function secretsOf(row, mode) {
  var sealed = row && row['secrets' + cap(mode)];
  var salt = row && row['salt' + cap(mode)];
  if (!sealed || !salt) return {};
  return JSON.parse(await decryptSplit(sealed, key(), salt));
}

/** Every value of one mode, secrets included: only for opening the gateway. */
async function settingsOf(row, mode) {
  return Object.assign({}, (row && row['values' + cap(mode)]) || {}, await secretsOf(row, mode));
}

function missingOf(def, all) {
  return fieldsOf(def).filter(function(f) { return f.required && !(all[f.name] != null && String(all[f.name]).trim() !== ''); }).map(function(f) { return f.name; });
}

/** One gateway as the screen sees it: never a secret's value. */
async function shown(def, row) {
  var keys = {};
  for (var i = 0; i < MODES.length; i++) {
    var mode = MODES[i];
    var secrets = await secretsOf(row, mode);
    keys[mode] = {
      values: Object.assign({}, (row && row['values' + cap(mode)]) || {}),
      secretsSet: Object.keys(secrets).filter(function(k) { return secrets[k] != null && secrets[k] !== ''; }),
      missing: missingOf(def, await settingsOf(row, mode)),
      checked: (row && row['checked' + cap(mode)]) || null
    };
  }
  return {
    gateway: def.name, label: def.label, enabled: Boolean(row && row.enabled), isDefault: Boolean(row && row.isDefault), mode: (row && row.mode) || 'test',
    fields: fieldsOf(def), keys: keys
  };
}

function rowsByGateway() {
  return PaymentOption.query().then(function(rows) {
    var by = {};
    rows.forEach(function(r) { by[r.gateway] = r; });
    return by;
  });
}

/** Every gateway this app offers, in the order they are registered, saved or not. */
async function list() {
  var by = await rowsByGateway();
  var out = [];
  var all = gateways();
  for (var i = 0; i < all.length; i++) out.push(await shown(all[i], by[all[i].name]));
  return out;
}

/** The typed values of one mode, checked: known names, text, not too long. */
function typedValues(def, values) {
  if (values == null) return null;
  if (typeof values !== 'object' || Array.isArray(values)) throw refuse('Keys must be given as { name: value }.');
  var known = {};
  fieldsOf(def).forEach(function(f) { known[f.name] = f; });
  var out = {};
  Object.keys(values).forEach(function(name) {
    if (!known[name]) throw refuse(def.label + ' has no setting "' + name + '".');
    var v = values[name] == null ? '' : values[name];
    if (typeof v !== 'string' && typeof v !== 'number') throw refuse(known[name].label + ' must be text.');
    v = String(v).trim();
    if (v.length > MAX_VALUE) throw refuse(known[name].label + ' is too long.');
    out[name] = v;
  });
  return out;
}

/**
 * The new stored form of one mode: plain values replaced as typed (empty
 * clears), a secret replaced only when something is typed (empty keeps it).
 */
async function mergedMode(def, row, mode, typed) {
  var values = Object.assign({}, (row && row['values' + cap(mode)]) || {});
  var secrets = await secretsOf(row, mode);
  var secretNames = fieldsOf(def).filter(function(f) { return f.secret; }).map(function(f) { return f.name; });
  Object.keys(typed).forEach(function(name) {
    if (secretNames.indexOf(name) !== -1) { if (typed[name] !== '') secrets[name] = typed[name]; }
    else if (typed[name] === '') delete values[name];
    else values[name] = typed[name];
  });
  var patch = {};
  patch['values' + cap(mode)] = values;
  if (Object.keys(secrets).length) {
    var sealed = await encryptSplit(JSON.stringify(secrets), key());
    patch['secrets' + cap(mode)] = sealed.ciphertext;
    patch['salt' + cap(mode)] = sealed.salt;
  }
  patch['checked' + cap(mode)] = null;
  return { patch: patch, all: Object.assign({}, values, secrets) };
}

function who(user) { return user ? String(user.id || user.email || '').slice(0, 25) || null : null; }

/**
 * Saves one gateway: { enabled?, mode?, isDefault?, keys?: { test?: {…}, live?: {…} } }.
 * Going live needs every required live key. The default is always a gateway
 * that is on: the first one turned on becomes it, and turning the default off
 * hands it to another that is on (or to none).
 */
async function save(name, body, user) {
  var def = defOf(name);
  body = body || {};
  var by = await rowsByGateway();
  var row = by[name] || null;
  var patch = {};
  var live = row ? { valuesLive: row.valuesLive, secretsLive: row.secretsLive, saltLive: row.saltLive } : {};
  var allLive = await settingsOf(live, 'live');

  if (body.keys != null && (typeof body.keys !== 'object' || Array.isArray(body.keys))) throw refuse('keys must be { test, live }.');
  for (var i = 0; i < MODES.length; i++) {
    var mode = MODES[i];
    var typed = typedValues(def, body.keys && body.keys[mode]);
    if (!typed) continue;
    var m = await mergedMode(def, row, mode, typed);
    Object.assign(patch, m.patch);
    if (mode === 'live') allLive = m.all;
  }
  if (body.enabled != null) patch.enabled = Boolean(body.enabled);
  if (body.mode != null) {
    if (MODES.indexOf(body.mode) === -1) throw refuse('mode must be test or live.');
    patch.mode = body.mode;
  }
  var mode2 = patch.mode || (row && row.mode) || 'test';
  if (mode2 === 'live') {
    var gaps = missingOf(def, allLive);
    if (gaps.length) {
      var labels = fieldsOf(def).filter(function(f) { return gaps.indexOf(f.name) !== -1; }).map(function(f) { return f.label; });
      throw refuse('Enter ' + def.label + '\'s live ' + labels.join(', ') + ' before switching it to live.', 400, 'PAYMENT_LIVE_KEYS_MISSING');
    }
  }
  var enabled = patch.enabled != null ? patch.enabled : Boolean(row && row.enabled);
  if (body.isDefault === true && !enabled) throw refuse('Turn ' + def.label + ' on before making it the default.');

  // The default is always a gateway that is on.
  var wasDefault = Boolean(row && row.isDefault);
  var otherDefault = Object.keys(by).find(function(k) { return k !== name && by[k].isDefault; }) || null;
  var isDefault;
  if (!enabled) isDefault = false;
  else if (body.isDefault === true || body.isDefault === false) isDefault = body.isDefault;
  else isDefault = wasDefault || !otherDefault;
  patch.isDefault = isDefault;
  var heir = wasDefault && !isDefault
    ? gateways().map(function(g) { return g.name; }).find(function(k) { return k !== name && by[k] && by[k].enabled; }) || null
    : null;

  patch.recordModifiedBy = who(user);
  await PaymentOption.transaction(async function(trx) {
    // One default at a time (a unique index says so too): the old one first.
    if (isDefault && otherDefault) await PaymentOption.query(trx).patch({ isDefault: false }).where({ gateway: otherDefault });
    if (row) await PaymentOption.query(trx).patch(patch).where({ gateway: name });
    else await PaymentOption.query(trx).insert(Object.assign({ id: generateId(), gateway: name, recordCreatedBy: who(user) }, patch));
    if (heir) await PaymentOption.query(trx).patch({ isDefault: true }).where({ gateway: heir });
  });
  return shown(def, (await rowsByGateway())[name]);
}

/**
 * Asks the gateway whether it takes the keys, without moving money:
 * { mode, keys? } — keys are what is typed but not saved (an empty secret is
 * the saved one). A test of the saved keys is kept, so the list can say so.
 */
async function test(name, body, opts) {
  var def = defOf(name);
  body = body || {};
  var mode = body.mode || 'test';
  if (MODES.indexOf(mode) === -1) throw refuse('mode must be test or live.');
  var row = (await rowsByGateway())[name] || null;
  var typed = typedValues(def, body.keys) || {};
  var all = await settingsOf(row, mode);
  var secretNames = fieldsOf(def).filter(function(f) { return f.secret; }).map(function(f) { return f.name; });
  var changed = false;
  Object.keys(typed).forEach(function(k) {
    if (secretNames.indexOf(k) !== -1 && typed[k] === '') return;
    if ((all[k] || '') !== typed[k]) changed = true;
    all[k] = typed[k];
  });
  var gaps = missingOf(def, all);
  var result;
  if (gaps.length) {
    result = { ok: false, message: 'Enter ' + fieldsOf(def).filter(function(f) { return gaps.indexOf(f.name) !== -1; }).map(function(f) { return f.label; }).join(', ') + ' first.' };
  } else if (def.supports.indexOf('checkKeys') === -1) {
    result = { ok: false, message: def.label + ' cannot be tested from here yet.' };
  } else {
    try {
      result = await openGateway(name, Object.assign({}, all, { test: mode === 'test' }), { timeoutMs: opts && opts.timeoutMs }).checkKeys({ signal: opts && opts.signal });
      result = { ok: result.ok, message: result.message };
    } catch (err) {
      if (err.code === 'STOPPED') throw err;
      result = { ok: false, message: err.message };
    }
  }
  if (!changed && row) {
    var keep = {};
    keep['checked' + cap(mode)] = { ok: result.ok, message: result.message, at: new Date().toISOString() };
    await PaymentOption.query().patch(keep).where({ gateway: name });
  }
  return result;
}

/**
 * The gateway the app pays through: by id, or the default. Refused, in
 * words, when it is off or its keys for the current mode are not all there.
 * @returns the opened gateway (lib/gateway.js), plus `mode`.
 */
async function open(name, options) {
  var by = await rowsByGateway();
  var row = name ? by[name] : Object.keys(by).map(function(k) { return by[k]; }).find(function(r) { return r.isDefault; });
  if (!name && !row) throw PaymentError('INVALID_INPUT', 'No payment gateway is on: turn one on in Payment options.');
  var def = defOf(name || row.gateway);
  if (!row || !row.enabled) throw PaymentError('INVALID_INPUT', def.label + ' is off: turn it on in Payment options.', { gateway: def.name });
  var all = await settingsOf(row, row.mode);
  var gaps = missingOf(def, all);
  if (gaps.length) throw PaymentError('INVALID_INPUT', def.label + '\'s ' + row.mode + ' keys are not all entered (' + gaps.join(', ') + '): see Payment options.', { gateway: def.name });
  var gw = openGateway(def.name, Object.assign({}, all, { test: row.mode === 'test' }), options);
  gw.mode = row.mode;
  return gw;
}

/**
 * The gateway a webhook call is checked with: its keys for the mode it is in
 * NOW, read on every call, so keys changed on the page (or Test → Live) count
 * at once. Not refused when the gateway is off: a payment started before it
 * was turned off still has to land.
 */
async function forWebhook(name, options) {
  var def = defOf(name);
  var row = (await rowsByGateway())[name];
  var mode = (row && row.mode) || 'test';
  var all = await settingsOf(row, mode);
  if (missingOf(def, all).length) throw refuse(def.label + '\'s ' + mode + ' keys are not entered: nothing to check this call with.', 503, 'PAYMENT_GATEWAY_NOT_SET_UP');
  var gw = openGateway(def.name, Object.assign({}, all, { test: mode === 'test' }), options);
  gw.mode = mode;
  return gw;
}

module.exports = { forWebhook: forWebhook, PaymentOption: PaymentOption, list: list, save: save, test: test, open: open, fieldsOf: fieldsOf };
