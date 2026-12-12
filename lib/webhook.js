// THE WEBHOOK — one handler for any gateway's calls:
//
//   app.post('/payments/payu/webhook', express.text({ type: () => true }), createWebhook({ gateway: gw, receive, log }))
//
// The call is checked FIRST (gw.parseWebhook: its signature, or the gateway
// asked), then answered, then receive(event) runs:
//   bad signature        401, nothing received
//   gateway unreachable  503 (while confirming a refund): the gateway sends it again
//   anything else wrong  400
//   good                 200, then receive(event) after the answer
// Every hit is logged as one line, without the body's secrets: only which
// fields came, never their values (a payment carries the customer's details).
var { readBody } = require('./body');

function createWebhook(deps) {
  if (!deps || !deps.gateway || typeof deps.gateway.parseWebhook !== 'function') throw new Error('createWebhook needs gateway: an opened gateway (payments.gateway(name, settings)).');
  if (typeof deps.receive !== 'function') throw new Error('createWebhook needs receive(event).');
  var log = deps.log || console;
  var tag = '[' + (deps.label || 'payments') + ']';

  return async function handle(req, res) {
    var fields = readBody(req.body);
    log.info(tag + ' hit ' + JSON.stringify({ gateway: deps.gateway.name, ip: req.ip, contentType: req.get('content-type') || null, fields: fields ? Object.keys(fields) : null }));
    var event;
    try {
      event = await deps.gateway.parseWebhook({ body: fields || req.body, headers: req.headers });
    } catch (err) {
      var code = err.code === 'BAD_SIGNATURE' ? 401 : (err.code === 'GATEWAY_UNREACHABLE' ? 503 : 400);
      log.warn(tag + ' refused: ' + err.message);
      return res.status(code).json({ error: err.message });
    }
    res.status(200).json({ ok: true });
    setImmediate(function() {
      Promise.resolve().then(function() { return deps.receive(event, req); }).catch(function(err) {
        log.warn(tag + ' receiving an event failed: ' + (err && err.message ? err.message : err));
      });
    });
  };
}

module.exports = { createWebhook: createWebhook };
