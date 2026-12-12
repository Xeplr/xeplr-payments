// PAYU — the contract's functions mapped onto PayU's API. Only the network
// calls live here; what is sent is requests.js, what came back answers.js
// (both pure and tested without PayU). These calls run against PayU's test
// mode in test/payu.live.test.js.
var { request } = require('../../http');
var { readBody } = require('../../body');
var { PaymentError } = require('../../errors');
var req = require('./requests');
var ans = require('./answers');

var G = 'PayU';

module.exports = {
  name: 'payu',
  label: 'PayU',
  // What a merchant enters. `group` and `help` are for the screen that asks
  // for them (@xeplr/ui-payments); `test` is the mode, set by that screen's
  // Test / Live switch, never typed.
  settings: [
    { name: 'key', label: 'Merchant key', required: true, group: 'Payments, UPI and refunds', help: 'PayU dashboard › Developers › Key and salt' },
    { name: 'salt', label: 'Merchant salt', secret: true, required: true, group: 'Payments, UPI and refunds' },
    { name: 'returnUrl', label: 'Return address', group: 'Payments, UPI and refunds', help: 'Where PayU sends the customer back after a UPI payment' },
    { name: 'clientId', label: 'Client ID', group: 'Payment links (optional)', help: 'PayU signs payment-link calls in with these, separately from key and salt' },
    { name: 'clientSecret', label: 'Client secret', secret: true, group: 'Payment links (optional)' },
    { name: 'merchantId', label: 'Merchant ID', group: 'Payment links (optional)' },
    { name: 'test', label: 'Test mode', kind: 'mode' }
  ],
  supports: ['createLink', 'upiIntent', 'status', 'refund', 'refundStatus', 'parseWebhook', 'checkKeys'],

  open: function(s, ctx) {
    var at = req.endpointsOf(s);
    var timeoutMs = ctx && ctx.timeoutMs;
    var token = null;

    function call(url, o) { return request(url, Object.assign({ gateway: G, timeoutMs: timeoutMs }, o)); }
    function command(form, o) { return call(at.command, { form: form, signal: o && o.signal }).then(function(r) { return r.body; }); }

    async function linkToken(signal) {
      if (!s.clientId || !s.clientSecret || !s.merchantId) throw PaymentError('INVALID_INPUT', 'PayU payment links need the Client ID, Client secret and Merchant ID.', { gateway: 'payu' });
      if (token && token.expiresAt - 60000 > Date.now()) return token.token;
      token = ans.tokenOf((await call(at.token, { form: req.tokenForm(s), signal: signal })).body);
      return token.token;
    }

    var self = {
      createLink: async function(i, o) {
        var t = await linkToken(o && o.signal);
        var r = await call(at.links, { json: req.linkBody(i), headers: { authorization: 'Bearer ' + t, merchantId: String(s.merchantId) }, signal: o && o.signal });
        return ans.linkOf(r.body, i);
      },
      upiIntent: async function(i, o) {
        if (!i.returnUrl && !s.returnUrl) throw PaymentError('INVALID_INPUT', 'PayU needs a return address for UPI: set returnUrl.', { gateway: 'payu' });
        var r = await call(at.pay, { form: req.upiIntentForm(i, s), signal: o && o.signal });
        return ans.intentOf(r.body, i);
      },
      status: async function(orderId, o) { return ans.statusOf(await command(req.statusForm(orderId, s), o), orderId); },
      refund: async function(paymentId, i, o) { return ans.refundOf(await command(req.refundForm(paymentId, i, s), o), paymentId, i); },
      refundStatus: async function(requestId, o) { return ans.refundStatusOf(await command(req.refundStatusForm(requestId, s), o), requestId); },
      // The key and salt, by asking about an order nobody made; the links
      // sign-in too when its settings are given.
      checkKeys: async function(o) {
        var id = req.newId('K', 20);
        var core = ans.keysCheckOf(await command(req.statusForm(id, s), o), id);
        if (!core.ok || !(s.clientId || s.clientSecret || s.merchantId)) return core;
        token = null;
        try { await linkToken(o && o.signal); } catch (err) { return { ok: false, message: 'Key and salt work, but payment links: ' + err.message.replace(/^PayU: /, '') }; }
        return { ok: true, message: 'PayU took the merchant key, salt and the payment links sign-in.' };
      },
      // A refund event carries no signature: PayU is asked, and its answer is the event.
      parseWebhook: async function(w, o) {
        var e = ans.eventOf(readBody(w.body), s);
        if (/^refund\./.test(e.type) && e.refund.gatewayRefundId) {
          var r = await self.refundStatus(e.refund.gatewayRefundId, o);
          return { type: 'refund.' + r.status, verified: true, refund: Object.assign({}, e.refund, r), raw: e.raw };
        }
        return e;
      }
    };
    return self;
  }
};
