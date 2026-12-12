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
  settings: [
    { name: 'key', label: 'Merchant key', required: true },
    { name: 'salt', label: 'Merchant salt', secret: true, required: true },
    { name: 'clientId', label: 'Client ID (payment links)' },
    { name: 'clientSecret', label: 'Client secret (payment links)', secret: true },
    { name: 'merchantId', label: 'Merchant ID (payment links)' },
    { name: 'returnUrl', label: 'Return address (where PayU sends the customer back)' },
    { name: 'test', label: 'Test mode', kind: 'boolean' }
  ],
  supports: ['createLink', 'upiIntent', 'status', 'refund', 'refundStatus', 'parseWebhook'],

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
