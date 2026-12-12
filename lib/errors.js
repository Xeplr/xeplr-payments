// ONE ERROR FOR EVERY GATEWAY. Its code says what went wrong in words an app
// can act on, whichever gateway it came from:
//   INVALID_INPUT        the app's call was wrong (amount, id, missing setting): fix the call
//   NOT_SUPPORTED        this gateway has no such function (PayU has links; PhonePe has none)
//   NOT_FOUND            the gateway knows no such payment, link or refund
//   GATEWAY_REFUSED      the gateway answered no (its own message in `message`, its code in `gatewayCode`)
//   GATEWAY_UNREACHABLE  no answer: network, timeout, 5xx. Safe to ask status() again; never blindly retry a refund
//   BAD_SIGNATURE        a webhook or return whose signature does not match: never trust it
//   CONTRACT             the gateway's code returned something outside the shared shapes: a bug in that gateway file
//   STOPPED              the caller's signal stopped the call
function PaymentError(code, message, extra) {
  var e = new Error(message);
  e.name = 'PaymentError';
  e.code = code;
  Object.assign(e, extra || {});
  return e;
}

var CODES = Object.freeze(['INVALID_INPUT', 'NOT_SUPPORTED', 'NOT_FOUND', 'GATEWAY_REFUSED', 'GATEWAY_UNREACHABLE', 'BAD_SIGNATURE', 'CONTRACT', 'STOPPED']);

module.exports = { PaymentError: PaymentError, CODES: CODES };
