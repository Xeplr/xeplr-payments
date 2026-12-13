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
| `checkKeys` | nothing | **check:** `{ ok, message }`: asks the gateway whether it takes these keys. Moves no money |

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

## Payment options: keys kept in the app's database

`@xeplr/payments/options` keeps **one set of payment options per app**: which gateways are on, which one is the default, and each gateway's test and live keys side by side. People set them on the **Payment options** page (`@xeplr/ui-payments`); your server pays with whatever is saved there:

```js
var options = require('@xeplr/payments/options');

var gw  = await options.open();         // the default gateway, in its own mode (test or live)
var payu = await options.open('payu');  // a named one
```

`open()` refuses, in plain words, when no gateway is on, the one named is off, or its keys for the current mode are not all entered.

**Each gateway has its own Test / Live switch.** Test keys and live keys are both kept; the switch picks which are used. A gateway cannot go live until its required live keys are saved. Several gateways can be on; exactly one is the default (turning the default off passes it to the next one that is on).

**Secrets never come back.** Salts and client secrets are sealed with `ENCRYPTION_KEY` (`@xeplr/utils`). The page only learns that one is saved; an empty secret on save keeps the saved one. "Test keys" asks the gateway with `checkKeys` and moves no money.

**Setup in the host app:**

1. Run `options.migrationsDir` in the app's database (table `payment_options`, one row per gateway) and `options.authMigrationsDir` in its auth database via `XEPLR_AUTH_MIGRATIONS`. Bind the models (`@xeplr/db`).
2. Spread `options.requiredEnv` (`ENCRYPTION_KEY`, **required**: the keys are sealed with it) into `env.required.js`.
3. Mount the routes: `app.use('/api/payments', options.router({ requireApi, audit }))`.
4. Mount the webhook addresses at the same place, and say what a confirmed payment does:

```js
app.use('/api/payments', options.webhooks({
  receive: async function(event) { /* event.type 'payment.paid', event.mode 'live', event.payment.orderId: mark the order paid */ },
  log: logger
}));
```

**Webhooks follow the page.** The page shows each gateway's address (`/api/payments/payu/webhook`): paste it once in the gateway's dashboard. Every call is checked with the keys saved on the page **for the mode the gateway is in now**, read on each call: change a key, or switch Test → Live, and the next call uses it, with no restart. A test payment arriving after going live is refused (401), so it never marks a real order paid. A gateway that is off still takes calls (a payment started before it was turned off must land); one whose keys are not entered answers 503 so the gateway sends it again. Each event carries `mode` beside `gateway`. This route is **public** (the gateway calls it, nobody signs in): the gateway's signature is the check. Its catalog is `options.webhooksCatalog`; its row is `migrations-auth/payments_0002_webhooks.sql`.

| Route | Does | API name |
|---|---|---|
| `GET /options` | Every gateway: on, default, mode, its fields, each mode's non-secret values and which secrets are saved | `List payment options` |
| `PATCH /options/:gateway` | `{ enabled?, mode?, isDefault?, keys?: { test?, live? } }` | `Save payment options` |
| `POST /options/:gateway/test` | `{ mode, keys? }` → `{ ok, message }` | `Test payment keys` |
| `POST /:gateway/webhook` | The gateway's call (`options.webhooks`). **Public**: checked by its signature | `Payment webhook` |

**Super Admin only, on purpose.** These keys move money for the whole app, not for one company, so the auth migration maps the three APIs and the **Payment options** menu to Super Admin alone (groups `payments:view`, `payments:manage`). A company admin cannot see or change them.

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
- The payment options are tested on a real Postgres database, made and dropped by the test.
- `test/payu.live.test.js` calls **PayU's test mode** when `PAYU_TEST_KEY` and `PAYU_TEST_SALT` are set (plus `PAYU_TEST_CLIENT_ID`, `PAYU_TEST_CLIENT_SECRET` and `PAYU_TEST_MERCHANT_ID` for links). No money moves.
