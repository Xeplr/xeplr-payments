// THE PAYMENT OPTIONS' ROUTES — mounted where the host says (e.g. /api/payments),
// behind its sign-in. A secret goes in and never comes out.
//
//   GET   /options                    every gateway: on, default, mode, fields, each mode's non-secret values
//   PATCH /options/:gateway           { enabled?, mode?, isDefault?, keys?: { test?, live? } }: an empty secret keeps the saved one
//   POST  /options/:gateway/test      { mode, keys? } → { ok, message }: asks the gateway, moves no money
//
// Each route checks its permission with the host's requireApi (API below).
// A test stops when the person leaves (the request closes).
var express = require('express');
var store = require('./store');

var API = { list: 'List payment options', save: 'Save payment options', test: 'Test payment keys' };

function answer(fn) {
  return function(req, res, next) {
    Promise.resolve().then(function() { return fn(req, res); }).then(function(out) {
      if (!res.headersSent) res.json(out);
    }).catch(function(err) {
      if (res.headersSent) return;
      if (err.code === 'STOPPED') return res.status(499).end();
      if (!err.status && err.name === 'PaymentError') err.status = 400;
      next(err);
    });
  };
}

function stopWhenGone(res) {
  var ctl = new AbortController();
  res.on('close', function() { if (!res.writableFinished) ctl.abort(); });
  return ctl.signal;
}

/**
 * @param {{ requireApi: (name: string) => Function, audit?: (entry: { userId, ip, action, gateway, ok, error? }) => any }} opts
 */
function router(opts) {
  if (!opts || typeof opts.requireApi !== 'function') throw new Error('@xeplr/payments options router: pass { requireApi }: each route checks its permission');
  var audit = opts.audit || function() {};
  var r = express.Router();

  r.get('/options', opts.requireApi(API.list), answer(async function() {
    return { dataArray: await store.list() };
  }));
  r.patch('/options/:gateway', opts.requireApi(API.save), answer(async function(req) {
    var entry = { userId: req.user && (req.user.id || req.user.email) || null, ip: req.ip || null, action: 'save', gateway: req.params.gateway };
    try {
      var out = await store.save(req.params.gateway, req.body, req.user);
      await audit(Object.assign(entry, { ok: true }));
      return out;
    } catch (err) {
      await audit(Object.assign(entry, { ok: false, error: err.message }));
      throw err;
    }
  }));
  r.post('/options/:gateway/test', opts.requireApi(API.test), answer(async function(req, res) {
    return store.test(req.params.gateway, req.body, { signal: stopWhenGone(res) });
  }));
  return r;
}

module.exports = { router: router, API: API };
