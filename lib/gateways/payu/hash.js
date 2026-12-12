// PayU's hashes: SHA-512, lower-case hex, of fields joined by "|". Verbatim
// from PayU's docs; the order is everything, so each formula is written out.
var crypto = require('crypto');

function sha512(text) { return crypto.createHash('sha512').update(text, 'utf8').digest('hex'); }
function v(x) { return x == null ? '' : String(x); }
function udfs(f) { return [f.udf1, f.udf2, f.udf3, f.udf4, f.udf5].map(v); }

/** A payment request (_payment): key|txnid|amount|productinfo|firstname|email|udf1..udf5||||||SALT */
function paymentHash(f, salt) {
  return sha512([f.key, f.txnid, f.amount, f.productinfo, f.firstname, f.email].map(v).concat(udfs(f), ['', '', '', '', '', salt]).join('|'));
}

/**
 * The answer PayU posts back (return and webhook):
 *   SALT|status||||||udf5|udf4|udf3|udf2|udf1|email|firstname|productinfo|amount|txnid|key
 * With additionalCharges sent, PayU puts them first: additionalCharges|SALT|status|…
 * A payment-link webhook signs with the client secret in the salt's place.
 */
function answerHash(f, secret) {
  var parts = [secret, v(f.status), '', '', '', '', ''].concat(udfs(f).reverse(), [f.email, f.firstname, f.productinfo, f.amount, f.txnid, f.key].map(v));
  if (f.additionalCharges != null && f.additionalCharges !== '') parts.unshift(String(f.additionalCharges));
  return sha512(parts.join('|'));
}

/** A postservice command (verify_payment, cancel_refund_transaction, check_action_status): key|command|var1|SALT */
function commandHash(key, command, var1, salt) {
  return sha512([key, command, var1, salt].map(v).join('|'));
}

/** Constant-time comparison of two hex hashes. */
function sameHash(a, b) {
  var x = Buffer.from(String(a || '').toLowerCase());
  var y = Buffer.from(String(b || '').toLowerCase());
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

module.exports = { paymentHash: paymentHash, answerHash: answerHash, commandHash: commandHash, sameHash: sameHash, sha512: sha512 };
