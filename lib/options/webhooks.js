// THE WEBHOOK ADDRESSES the Payment options page shows: one per gateway,
//
//   POST /:gateway/webhook      (e.g. /api/payments/payu/webhook)
//
// PUBLIC: the gateway calls it, nobody is signed in. What makes a call
// trustworthy is the gateway's own check (lib/webhook.js: its signature, or
// the gateway asked), done with the keys SAVED on the page for the mode the
// gateway is in now, read on every call (store.forWebhook). So a key changed
// on the page, or Test → Live, counts from the next call, with no restart.
//
// A call in the other mode's keys (a test payment after going live) is
// refused as unsigned: a test payment never marks a real order paid.
//   unknown gateway          404
//   keys not entered         503 (the gateway sends it again later)
//   then as lib/webhook.js:  401 bad signature, 503 unreachable, 400 else, 200 + receive(event)
// The event carries `mode` ('test' | 'live') beside `gateway`.
var express = require('express');
var store = require('./store');
var { createWebhook } = require('../webhook');

/**
 * @param {{ receive: (event, req) => any, log?: { info, warn } }} opts
 */
function webhooks(opts) {
  if (!opts || typeof opts.receive !== 'function') throw new Error('@xeplr/payments options.webhooks: pass { receive(event) }: what to do with a payment the gateway confirmed');
  var log = opts.log || console;
  var r = express.Router();
  r.post('/:gateway/webhook', express.text({ type: function() { return true; }, limit: '1mb' }), function(req, res) {
    var name = req.params.gateway;
    store.forWebhook(name).then(function(gw) {
      var receive = function(event, rq) { return opts.receive(Object.assign({ mode: gw.mode }, event), rq); };
      return createWebhook({ gateway: gw, receive: receive, log: log, label: 'payments' })(req, res);
    }).catch(function(err) {
      log.warn('[payments] ' + name + ' webhook refused: ' + err.message);
      if (!res.headersSent) res.status(err.status || 500).json({ error: err.message });
    });
  });
  return r;
}

module.exports = { webhooks: webhooks };
