# @xeplr/payments

One contract for payment gateways, **API only**: no checkout pages to build. Your server calls the same functions whichever gateway a merchant uses, and every gateway answers in the same shapes. **PayU** is the first gateway; Razorpay and PhonePe follow as one file each.

```
npm install @xeplr/payments
```

No dependencies. Node 20.3 or later. MIT.

```js
var payments = require('@xeplr/payments');

var gw = payments.gateway('payu', { key, salt, clientId, clientSecret, merchantId, returnUrl, test: true });

var link   = await gw.createLink({ amount: 50000, description: 'Invoice 7', customer, notify: { sms: true } });   // { linkId, url, … }
var intent = await gw.upiIntent({ amount: 10000, orderId: 'O1', description: 'Order O1', customer, device: { ip, userAgent } });  // { upiUrl }
var pay    = await gw.status('O1');                                // { status: 'pending' | 'paid' | 'failed', paymentId, amount, … }
var back   = await gw.refund(pay.paymentId, { amount: 5000 });     // { gatewayRefundId, status: 'pending' }
var now    = await gw.refundStatus(back.gatewayRefundId);          // { status: 'pending' | 'succeeded' | 'failed' }
```

## The contract: one source of truth

Every gateway answers to the same contract (`lib/contract.js`):

- **The same functions.** A gateway says which it supports. It must support `status` and `parseWebhook`; the rest are optional. Calling one it doesn't support is a `NOT_SUPPORTED` error, not a crash. `gw.supports` lists them.
- **Every input checked before any gateway sees it:** amounts, ids, customer details, the customer's device. A bad call never reaches a gateway.
- **Every answer checked before your code sees it.** A gateway's own words (PayU's "captured", "userCancelled") stop inside its file. If a gateway file ever returns something outside the shapes below, the call fails with `CONTRACT`, naming what was wrong.
- **Money is always whole paise:** `10000` is ₹100.00. Each gateway converts to its own form inside its file.

| Function | Takes | Gives |
|---|---|---|
| `createLink` | `{ amount, description, linkId?, customer?, notify?: { email, sms, whatsapp }, expiresAt?, returnUrl? }` | **link:** `{ linkId, url, amount, currency, status: 'active'\|'paid'\|'expired'\|'cancelled', expiresAt }` |
| `upiIntent` | `{ amount, orderId, description, customer: { name, email, phone }, device: { ip, userAgent }, upiApp?, returnUrl? }` | **intent:** `{ orderId, paymentId, upiUrl: 'upi://pay?…', status: 'pending', amount }` |
| `status` | `orderId` | **payment:** `{ orderId, paymentId, status: 'pending'\|'paid'\|'failed', amount, currency, method, bankReference, error }` |
| `refund` | `paymentId, { amount, refundId? }` | **refund:** `{ gatewayRefundId, paymentId, amount, status: 'pending'\|'succeeded'\|'failed' }` |
| `refundStatus` | `gatewayRefundId` | **refund** |
| `parseWebhook` | `{ body, headers }` | **event:** `{ type, verified, payment? \| refund? \| dispute? }` |

Every answer also carries `gateway` (its name) and `raw` (what the gateway said, for your records).

Event types: `payment.paid`, `payment.failed`, `payment.pending`, `refund.succeeded`, `refund.failed`, `refund.pending`, `dispute`.

**Only `paid` is paid.** A payment that is still `pending` must not be treated as paid; ask `status()` again later, or wait for its webhook.

## Errors

Every failure is a `PaymentError` with a `code`:

| Code | Means | What to do |
|---|---|---|
| `INVALID_INPUT` | Your call was wrong, or a setting is missing | Fix the call |
| `NOT_SUPPORTED` | This gateway has no such function | Use another function or gateway |
| `NOT_FOUND` | The gateway knows no such payment, link or refund | |
| `GATEWAY_REFUSED` | The gateway said no; its words are in `message`, its code in `gatewayCode` | Show or log it |
| `GATEWAY_UNREACHABLE` | No answer: network, timeout, 5xx | Ask `status()` again. **Never blindly retry a refund**: it could be made twice |
| `BAD_SIGNATURE` | A webhook whose signature doesn't match | Ignore it |
| `CONTRACT` | A gateway file returned something outside the shapes | A bug in that gateway file |
| `STOPPED` | Your `signal` stopped the call | |

Nothing is ever retried for you: a repeated payment or refund is money moved twice. Calls take a 30-second time limit (`gateway(name, settings, { timeoutMs })`), and each function takes an optional last argument `{ signal }` to stop it.

## Webhooks

```js
app.post('/payments/payu/webhook',
  express.text({ type: function() { return true; } }),
  payments.createWebhook({ gateway: gw, receive: async function(event) { /* mark the order paid… */ }, log: console }));
```

- **The call is checked first**, then answered, then `receive(event)` runs.
  - A forged or unsigned payment is answered **401** and never received.
  - A refund carries no signature at PayU, so the gateway is **asked** about it before it's trusted. If PayU can't be reached, the call is answered **503**, so PayU sends it again.
  - Anything else wrong is answered **400**.
- **Every hit is logged as one line naming the fields that came, never their values.** A payment carries the customer's details.
- A failure inside `receive` is logged, not thrown.

Disputes come with `verified: false`: PayU doesn't sign them. Treat them as a prompt to look in the PayU dashboard.

## PayU

**Settings** (from PayU's dashboard; turn Test mode on for test keys):

| Setting | Needed for |
|---|---|
| `key`, `salt` | Everything: required |
| `clientId`, `clientSecret`, `merchantId` | Payment links. PayU signs link calls in with these, separately from key and salt |
| `returnUrl` | UPI: PayU requires a return address even for API payments |
| `test: true` | PayU's test environment |

What each function uses at PayU:

- `upiIntent`: the server-to-server `_payment` call with `pg=UPI`, `bankcode=INTENT`, `txn_s2s_flow=4`. **PayU switches UPI by API on per merchant**; if it's refused, ask PayU to enable it. Show `upiUrl` as a QR code, or open it on the phone.
- `status`: `verify_payment`.
- `refund`: `cancel_refund_transaction`. Your `refundId` (at most 23 characters) is PayU's unique token, so the same refund sent twice is refused, not paid twice. One is made for you if you don't give one.
- `refundStatus`: `check_action_status`.
- `createLink`: the Payment Links API (OAuth). `linkId` becomes PayU's invoice number. The sign-in token is kept until just before it runs out.
- `parseWebhook`: payments are checked with PayU's reverse hash: the salt, or the client secret for payment-link webhooks.

**No UPI Collect.** NPCI switched off UPI Collect requests on 28 February 2026, except for two merchant categories. UPI intent is the API way to take UPI.

**No cards by API.** Sending card numbers through your own server needs PCI-DSS certification. Use a payment link for cards.

## Adding a gateway

```js
payments.registerGateway({
  name: 'mygateway', label: 'My Gateway',
  settings: [{ name: 'apiKey', label: 'API key', secret: true, required: true }],
  supports: ['status', 'refund', 'refundStatus', 'parseWebhook'],
  open: function(settings, ctx) { return { status: async function(orderId, o) { … }, … }; }
});
```

`registerGateway` refuses a gateway that names a function outside the contract or doesn't support `status` and `parseWebhook`. `gateway()` refuses one whose `open()` doesn't give every function it lists. Each gateway's `settings` describe the form a screen draws to collect them.

## Tests

```
npm test
```

- The contract, PayU's hashes, its requests and its documented answers are tested without PayU.
- The network helper and the webhook are tested on real local servers.
- `test/payu.live.test.js` calls **PayU's test mode** when `PAYU_TEST_KEY` and `PAYU_TEST_SALT` are set (plus `PAYU_TEST_CLIENT_ID`, `PAYU_TEST_CLIENT_SECRET` and `PAYU_TEST_MERCHANT_ID` for links). No money moves.
