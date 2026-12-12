// PayU's pure parts: the hashes (each written out by hand here, from PayU's
// docs), what is sent, and PayU's documented answers read into the contract.
var { test } = require('node:test');
var assert = require('node:assert/strict');
var crypto = require('crypto');
var hash = require('../lib/gateways/payu/hash');
var req = require('../lib/gateways/payu/requests');
var ans = require('../lib/gateways/payu/answers');
var money = require('../lib/gateways/payu/money');
var { readBody } = require('../lib/body');

var S = { key: 'gtKFFx', salt: 'eCwWELxi', clientSecret: 'cs-123', test: true };
var sha = function(t) { return crypto.createHash('sha512').update(t).digest('hex'); };
var customer = { name: 'Asha', email: 'asha@example.com', phone: '9876543210' };

test('the payment hash: key|txnid|amount|productinfo|firstname|email|udf1..5||||||SALT', function() {
  var f = { key: 'gtKFFx', txnid: 'O1', amount: '100.00', productinfo: 'Order O1', firstname: 'Asha', email: 'asha@example.com', udf1: 'u1' };
  assert.equal(hash.paymentHash(f, 'eCwWELxi'), sha('gtKFFx|O1|100.00|Order O1|Asha|asha@example.com|u1||||||||||eCwWELxi'));
});

test('the answer hash, reversed: SALT|status||||||udf5..udf1|email|firstname|productinfo|amount|txnid|key; additionalCharges first when sent', function() {
  var f = { key: 'gtKFFx', txnid: 'O1', amount: '100.00', productinfo: 'Order O1', firstname: 'Asha', email: 'asha@example.com', status: 'success', udf1: 'u1' };
  assert.equal(hash.answerHash(f, 'eCwWELxi'), sha('eCwWELxi|success||||||||||u1|asha@example.com|Asha|Order O1|100.00|O1|gtKFFx'));
  assert.equal(hash.answerHash(Object.assign({ additionalCharges: '2.00' }, f), 'eCwWELxi'), sha('2.00|eCwWELxi|success||||||||||u1|asha@example.com|Asha|Order O1|100.00|O1|gtKFFx'));
});

test('a command hash: key|command|var1|SALT; hashes compared whatever their case, never an empty one', function() {
  assert.equal(hash.commandHash('gtKFFx', 'verify_payment', 'O1', 'eCwWELxi'), sha('gtKFFx|verify_payment|O1|eCwWELxi'));
  assert.equal(hash.sameHash('ABC', 'abc'), true);
  assert.equal(hash.sameHash('abc', 'abd'), false);
  assert.equal(hash.sameHash('', ''), false);
  assert.equal(hash.sameHash(null, 'a'), false);
});

test('money: paise to PayU\'s rupees and back; India time both ways', function() {
  assert.equal(money.rupees(10050), '100.50');
  assert.deepEqual([money.paiseOf('100.50'), money.paiseOf('1,000'), money.paiseOf(2.5), money.paiseOf('0'), money.paiseOf('x'), money.paiseOf(null)], [10050, 100000, 250, null, null, null]);
  assert.equal(money.istText('2026-12-12T06:30:00.000Z'), '2026-12-12 12:00:00');
  assert.equal(money.isoOfIst('2026-12-12 12:00:00'), '2026-12-12T06:30:00.000Z');
  assert.equal(money.isoOfIst(''), null);
});

test('test or live addresses; one can be pointed elsewhere', function() {
  assert.equal(req.endpointsOf({ test: true }).pay, 'https://test.payu.in/_payment');
  assert.equal(req.endpointsOf({ test: 'true' }).links, 'https://uatoneapi.payu.in/payment-links');
  assert.equal(req.endpointsOf({}).command, 'https://info.payu.in/merchant/postservice.php?form=2');
  assert.equal(req.endpointsOf({ endpoints: { token: 'http://127.0.0.1:1/t' } }).token, 'http://127.0.0.1:1/t');
  assert.equal(req.newId('R', 23).length, 23);
  assert.notEqual(req.newId('R', 23), req.newId('R', 23));
});

test('a UPI intent: UPI, INTENT, flow 4, the customer\'s device, rupees, and a hash PayU can check', function() {
  var f = req.upiIntentForm({ amount: 10000, orderId: 'O1', description: 'Order O1', customer: customer, device: { ip: '10.0.0.1', userAgent: 'UA' }, upiApp: 'phonepe' }, Object.assign({ returnUrl: 'https://shop.example/back' }, S));
  assert.deepEqual([f.pg, f.bankcode, f.txn_s2s_flow, f.amount, f.s2s_client_ip, f.s2s_device_info, f.surl, f.furl, f.upiAppName], ['UPI', 'INTENT', '4', '100.00', '10.0.0.1', 'UA', 'https://shop.example/back', 'https://shop.example/back', 'phonepe']);
  assert.equal(f.hash, sha('gtKFFx|O1|100.00|Order O1|Asha|asha@example.com|||||||||||eCwWELxi'));
  var own = req.upiIntentForm({ amount: 100, orderId: 'O2', description: 'd', customer: customer, device: { ip: 'i', userAgent: 'u' }, returnUrl: 'https://own' }, S);
  assert.equal(own.surl, 'https://own');
  assert.equal(own.upiAppName, undefined);
});

test('status, refund and refund-status commands', function() {
  var st = req.statusForm('O1', S);
  assert.deepEqual([st.command, st.var1, st.hash], ['verify_payment', 'O1', sha('gtKFFx|verify_payment|O1|eCwWELxi')]);
  var r = req.refundForm('403993715521', { amount: 5000, refundId: 'R1' }, S);
  assert.deepEqual([r.command, r.var1, r.var2, r.var3, r.var5], ['cancel_refund_transaction', '403993715521', 'R1', '50.00', undefined]);
  assert.equal(r.hash, sha('gtKFFx|cancel_refund_transaction|403993715521|eCwWELxi'));
  var made = req.refundForm('1', { amount: 100, notifyUrl: 'https://n' }, S);
  assert.equal(made.var2.length, 23);
  assert.equal(made.var5, 'https://n');
  assert.equal(req.refundStatusForm('7800456', S).command, 'check_action_status');
});

test('a payment link: rupees, our id as the invoice number, India-time expiry, who it is sent to', function() {
  var b = req.linkBody({ amount: 50000, description: 'Invoice 7', linkId: 'INV7', expiresAt: '2026-12-20T18:30:00Z', customer: customer, notify: { sms: true }, returnUrl: 'https://back' });
  assert.deepEqual(b, { subAmount: 500, description: 'Invoice 7', source: 'API', invoiceNumber: 'INV7', viaEmail: false, viaSms: true, viaWhatsapp: false,
    expiryDate: '2026-12-21 00:00:00', customer: customer, successURL: 'https://back', failureURL: 'https://back' });
  var bare = req.linkBody({ amount: 150, description: 'x' });
  assert.deepEqual([bare.subAmount, bare.invoiceNumber.length, bare.customer, bare.expiryDate], [1.5, 25, undefined, undefined]);
  assert.deepEqual(req.tokenForm({ clientId: 'c', clientSecret: 's' }).grant_type, 'client_credentials');
});

test('verify_payment: success is paid, failure failed, everything else pending; Not Found is NOT_FOUND', function() {
  var body = { status: 1, msg: '1 out of 1 Transactions Fetched Successfully', transaction_details: { O1: {
    mihpayid: '403993715521', txnid: 'O1', amt: '100.00', status: 'success', unmappedstatus: 'captured', mode: 'UPI', bank_ref_num: 'B1', error_Message: 'NO ERROR' } } };
  var p = ans.statusOf(body, 'O1');
  assert.deepEqual([p.orderId, p.paymentId, p.status, p.amount, p.currency, p.method, p.bankReference, p.error], ['O1', '403993715521', 'paid', 10000, 'INR', 'UPI', 'B1', null]);
  var failed = ans.statusOf({ transaction_details: { O2: { mihpayid: '9', status: 'failure', unmappedstatus: 'userCancelled', transaction_amount: '5', error_Message: 'Cancelled by user' } } }, 'O2');
  assert.deepEqual([failed.status, failed.error, failed.amount], ['failed', 'Cancelled by user', 500]);
  assert.throws(function() { ans.statusOf({ status: 0, transaction_details: { O3: { mihpayid: 'Not Found', status: 'Not Found' } } }, 'O3'); }, function(e) { return e.code === 'NOT_FOUND'; });
  assert.throws(function() { ans.statusOf(null, 'O3'); }, function(e) { return e.code === 'NOT_FOUND'; });
  assert.deepEqual(['pending', 'Pending', ''].map(function(s) { return ans.paymentStatusOf(s, 'initiated'); }), ['pending', 'pending', 'pending']);
  assert.deepEqual(['bounced', 'dropped', 'autoRefund', 'failed'].map(function(u) { return ans.paymentStatusOf('', u); }), ['failed', 'failed', 'failed', 'failed']);
  assert.equal(ans.paymentStatusOf('failed'), 'failed');
});

test('a UPI intent answer: the intent link wherever PayU keeps it, made a upi:// address; a refusal in PayU\'s words', function() {
  var input = { orderId: 'O1', amount: 10000 };
  var a = ans.intentOf({ metaData: { txnStatus: 'pending', referenceId: 'ref9' }, result: { intentURIData: 'pa=payu@axis&pn=PayU&am=100.00&tr=403993715521' } }, input);
  assert.deepEqual([a.upiUrl, a.paymentId, a.status, a.amount], ['upi://pay?pa=payu@axis&pn=PayU&am=100.00&tr=403993715521', 'ref9', 'pending', 10000]);
  assert.equal(ans.intentOf({ status: 'success', mihpayid: 77, intentURIData: 'upi://pay?pa=x' }, input).upiUrl, 'upi://pay?pa=x');
  assert.equal(ans.intentOf({ result: { paymentId: 5, intentURIData: '?pa=x' } }, input).upiUrl, 'upi://pay?pa=x');
  assert.equal(ans.intentOf({ result: { intentURIData: 'pa=x' } }, input).paymentId, null);
  assert.throws(function() { ans.intentOf({ status: 'failed', error: 'E001', error_Message: 'Invalid hash' }, input); }, function(e) { return e.code === 'GATEWAY_REFUSED' && /Invalid hash \(E001\)/.test(e.message) && e.gatewayCode === 'E001'; });
  assert.throws(function() { ans.intentOf({ status: 'error', message: 'Down' }, input); }, /Down/);
  assert.throws(function() { ans.intentOf({ metaData: { message: 'S2S not enabled' } }, input); }, /S2S not enabled/);
  assert.throws(function() { ans.intentOf({}, input); }, /no UPI intent was given/);
  assert.throws(function() { ans.intentOf('<html>', input); }, /not JSON/);
});

test('a refund answer: status 1 or code 102 is queued (pending); "not exists" is NOT_FOUND; else refused', function() {
  var r = ans.refundOf({ status: 1, msg: 'Refund Request Queued', request_id: 7800456, mihpayid: '403993715521' }, '403993715521', { amount: 5000 });
  assert.deepEqual([r.gatewayRefundId, r.paymentId, r.amount, r.status], ['7800456', '403993715521', 5000, 'pending']);
  assert.equal(ans.refundOf({ status: 0, error_code: 102, request_id: 1 }, 'P', { amount: 1 }).status, 'pending');
  assert.throws(function() { ans.refundOf({ status: 0, msg: 'transaction not exists' }, 'P', { amount: 1 }); }, function(e) { return e.code === 'NOT_FOUND'; });
  assert.throws(function() { ans.refundOf({ status: 0, msg: 'token already used or request pending', error_code: 105 }, 'P', { amount: 1 }); }, function(e) { return e.code === 'GATEWAY_REFUSED' && e.gatewayCode === '105'; });
  assert.throws(function() { ans.refundOf(null, 'P', { amount: 1 }); }, /refund was refused/);
});

test('a refund\'s status, in either of PayU\'s answer forms; its words made the contract\'s', function() {
  var nested = ans.refundStatusOf({ status: 1, transaction_details: { 7800456: { 403993715521: { mihpayid: '403993715521', amt: '50.00', status: 'success' } } } }, '7800456');
  assert.deepEqual([nested.status, nested.amount, nested.paymentId], ['succeeded', 5000, '403993715521']);
  var flat = ans.refundStatusOf({ status: 1, request_id: '7800456', refund_status: 'processing', refund_amount: '50.00', mihpayid: 'P' }, '7800456');
  assert.deepEqual([flat.status, flat.amount], ['pending', 5000]);
  assert.equal(ans.refundStatusOf({ status: 1, transaction_details: { R: { status: 'FAILURE' } } }, 'R').status, 'failed');
  assert.throws(function() { ans.refundStatusOf({ status: 0 }, 'R'); }, function(e) { return e.code === 'NOT_FOUND'; });
  assert.throws(function() { ans.refundStatusOf({ status: 1, transaction_details: { R: 'No action status found' } }, 'R'); }, function(e) { return e.code === 'NOT_FOUND'; });
  assert.deepEqual(['QUEUED', 'IN PROGRESS', 'od_hit', 'succeeded', 'failed'].map(ans.refundStatusWord), ['pending', 'pending', 'pending', 'succeeded', 'failed']);
});

test('the links sign-in: token and when it runs out; a refusal in PayU\'s words', function() {
  var t = ans.tokenOf({ access_token: 'tok', token_type: 'Bearer', expires_in: 7199, created_at: 1765500000 });
  assert.deepEqual(t, { token: 'tok', expiresAt: (1765500000 + 7199) * 1000 });
  assert.ok(ans.tokenOf({ access_token: 'x' }).expiresAt > Date.now() + 7000 * 1000);
  assert.throws(function() { ans.tokenOf({ error: 'invalid_client', error_description: 'Client authentication failed' }); }, function(e) { return /Client authentication failed/.test(e.message) && e.gatewayCode === 'invalid_client'; });
  assert.throws(function() { ans.tokenOf(null); }, /no token/);
});

test('a link answer: status 0 is made; its address, invoice number, total and expiry', function() {
  var l = ans.linkOf({ status: 0, message: 'paymentLink generated', result: { subAmount: 500, totalAmount: 500, invoiceNumber: 'INV7', paymentLink: 'https://u.payu.in/abc', active: true, expiryDate: '2026-12-21 00:00:00' } }, { amount: 50000 });
  assert.deepEqual([l.linkId, l.url, l.amount, l.status, l.expiresAt], ['INV7', 'https://u.payu.in/abc', 50000, 'active', '2026-12-20T18:30:00.000Z']);
  assert.equal(ans.linkOf({ status: 0, result: { invoiceNumber: 'I', paymentLink: 'https://x', active: false } }, { amount: 5 }).status, 'cancelled');
  assert.equal(ans.linkOf({ status: 0, result: { invoiceNumber: 'I', paymentLink: 'https://x' } }, { amount: 5 }).amount, 5);
  assert.throws(function() { ans.linkOf({ status: -1, message: 'invoiceNumber already exists', errorCode: 'PL001' }, { amount: 5 }); }, function(e) { return /already exists/.test(e.message) && e.gatewayCode === 'PL001'; });
  assert.throws(function() { ans.linkOf(null, { amount: 5 }); }, /link was refused/);
});

function signed(fields, secret) { return Object.assign({}, fields, { hash: hash.answerHash(fields, secret) }); }
var PAID = { key: 'gtKFFx', txnid: 'O1', amount: '100.00', productinfo: 'Order O1', firstname: 'Asha', email: 'asha@example.com', status: 'success', unmappedstatus: 'captured', mihpayid: '403993715521', mode: 'UPI' };

test('a payment webhook: its hash checked with the salt, or the client secret for a link\'s', function() {
  var e = ans.eventOf(signed(PAID, S.salt), S);
  assert.deepEqual([e.type, e.verified, e.payment.orderId, e.payment.paymentId, e.payment.amount], ['payment.paid', true, 'O1', '403993715521', 10000]);
  assert.equal(ans.eventOf(signed(PAID, S.clientSecret), S).type, 'payment.paid', 'a payment-link webhook');
  assert.equal(ans.eventOf(signed(Object.assign({}, PAID, { status: 'failure', unmappedstatus: 'bounced' }), S.salt), S).type, 'payment.failed');
  assert.equal(ans.eventOf(signed(Object.assign({}, PAID, { status: 'pending', unmappedstatus: 'initiated' }), S.salt), S).type, 'payment.pending');
  var forged = Object.assign(signed(PAID, S.salt), { amount: '1.00' });
  assert.throws(function() { ans.eventOf(forged, S); }, function(e) { return e.code === 'BAD_SIGNATURE'; });
  assert.throws(function() { ans.eventOf({ hello: 1 }, S); }, function(e) { return e.code === 'BAD_SIGNATURE'; });
  assert.throws(function() { ans.eventOf(null, S); }, function(e) { return e.code === 'BAD_SIGNATURE'; });
});

test('refund and dispute webhooks carry no signature: verified false', function() {
  var r = ans.eventOf({ merchantTxnId: 'O1', mihpayid: '403993715521', request_id: '7800456', amt: '50.00', status: 'success', action: 'refund' }, S);
  assert.deepEqual([r.type, r.verified, r.refund.gatewayRefundId, r.refund.amount, r.refund.orderId], ['refund.succeeded', false, '7800456', 5000, 'O1']);
  assert.equal(ans.eventOf({ action: 'refund', status: 'failure' }, S).refund.paymentId, null);
  var d = ans.eventOf({ type: 'payments', event: 'dispute', cb_id: 'CB1', txn_id: 403993715521, cb_amount: '100.00', cb_status: 'New', reason_code: '13.1', due_date: '2026-12-30' }, S);
  assert.deepEqual([d.type, d.verified, d.dispute.id, d.dispute.paymentId, d.dispute.amount, d.dispute.status], ['dispute', false, 'CB1', '403993715521', 10000, 'New']);
  var bare = ans.eventOf({ event: 'dispute' }, S).dispute;
  assert.deepEqual([bare.id, bare.paymentId, bare.status, bare.reason, bare.dueDate], [null, null, null, null, null]);
});

test('a webhook body, whatever it came as', function() {
  assert.deepEqual(readBody({ a: '1' }), { a: '1' });
  assert.equal(readBody([1]), null);
  assert.deepEqual(readBody('{"action":"refund"}'), { action: 'refund' });
  assert.deepEqual(readBody(Buffer.from('txnid=O1&status=success')), { txnid: 'O1', status: 'success' });
  assert.equal(readBody('  '), null);
  assert.equal(readBody('[1]'), null);
  assert.equal(readBody(undefined), null);
});

test('refused before any call: links without their sign-in settings, UPI without a return address', async function() {
  var payments = require('..');
  var gw = payments.gateway('payu', { key: 'k', salt: 's', test: true });
  await assert.rejects(gw.createLink({ amount: 100, description: 'x' }), function(e) { return e.code === 'INVALID_INPUT' && /Client ID, Client secret and Merchant ID/.test(e.message); });
  await assert.rejects(gw.upiIntent({ amount: 100, orderId: 'O1', description: 'x', customer: customer, device: { ip: 'i', userAgent: 'u' } }),
    function(e) { return e.code === 'INVALID_INPUT' && /return address/.test(e.message); });
});

test('checkKeys: "Not Found" for an order nobody made means the key and salt were taken; else PayU\'s words', function() {
  assert.deepEqual(ans.keysCheckOf({ status: 0, transaction_details: { K1: { mihpayid: 'Not Found', status: 'Not Found' } } }, 'K1'), { ok: true, message: 'PayU took the merchant key and salt.' });
  assert.deepEqual(ans.keysCheckOf({ status: 0, msg: 'Invalid Hash.' }, 'K1'), { ok: false, message: 'PayU refused the merchant key or salt: Invalid Hash.' });
  assert.equal(ans.keysCheckOf(null, 'K1').message, 'PayU refused the merchant key or salt.');
});
