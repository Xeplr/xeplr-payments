# @xeplr/payments — map

One contract for payment gateways, API only (no checkout pages). PayU first.
No dependencies.

## What lives where

- `index.js` — the exports. Nothing else.
- `lib/contract.js` — THE source of truth: `FUNCTIONS`, the status lists, `checkInput` (every call, before a gateway) and `checkAnswer` (every answer, before the app; `CONTRACT` on any mismatch). Money is integer paise everywhere.
- `lib/gateway.js` — `gateway(name, settings, { timeoutMs })`: required settings, `NOT_SUPPORTED`, then checkInput → gateway → checkAnswer. Adds `gateway` to every answer.
- `lib/gateways/index.js` — the registry: `registerGateway` (refuses unknown functions; status + parseWebhook required), `gatewayOf`, `gateways`. Registers PayU.
- `lib/gateways/payu/` — `requests.js` (pure: forms/bodies, `ENDPOINTS`, `endpointsOf`), `answers.js` (pure: PayU's answers → contract shapes, `eventOf`), `hash.js` (the three SHA-512 formulas, verbatim), `money.js` (paise ↔ "100.00", India time), `index.js` (the network calls only).
- `lib/http.js` — `request()`: fetch with timeout + caller's signal; 5xx/no answer = `GATEWAY_UNREACHABLE`; never retries.
- `lib/webhook.js` — `createWebhook({ gateway, receive, log, label })`: parse/verify first (401 bad signature, 503 unreachable, 400 else), 200, then `receive` in setImmediate. Logs field names, never values.
- `options.js` (`@xeplr/payments/options`) — the app's saved options: `open`, `list`, `save`, `test`, `router`, `catalog`, `requiredEnv`, both migration dirs. Kept apart so the core needs no database.
- `lib/options/store.js` — `PaymentOption` (table `payment_options`, one row per gateway, app-wide: `multiTenant` false). `shown()` never returns secrets; `save` keeps a saved secret when the box is empty; the default moves to the next gateway that is on; `open()` refuses in plain words.
- `lib/options/router.js` — GET /options, PATCH /options/:gateway, POST /options/:gateway/test (`API` names). `lib/options/catalog.js` — groups + menu.
- `lib/options/webhooks.js` — `webhooks({ receive, log })`: POST /:gateway/webhook, PUBLIC; per call `store.forWebhook` opens the gateway with the keys of its CURRENT mode (off is fine; no keys = 503), then `lib/webhook.js`; adds `mode` to the event. Catalog `catalog.webhooks`.
- `migrations/` (payment_options) and `migrations-auth/` (menu + apis, **Super Admin only**: app-wide keys; 0002 = the public webhook row).
- `lib/body.js` — `readBody`: object / JSON / form. `lib/errors.js` — `PaymentError` + the codes.

## To change X, edit Y

- A new gateway → `lib/gateways/<name>/` split like payu (requests / answers pure, index network), registered in `lib/gateways/index.js`, README section, tests (pure + `<name>.live.test.js` with `// @live-only`).
- A new function for every gateway → `FUNCTIONS`, `INPUTS` and a shape in `contract.js`; gateways add it to `supports` as they implement it.
- A new setting for a gateway → its `settings` list (`group`, `help`, `secret`, `required`); the options store and the page draw from it. `kind: 'mode'` (test) is the per-gateway switch, not a field.
- PayU sends a new answer form → `answers.js` + a case in `test/payu.test.js` with the body as PayU sent it.

## Traps

- Never retry a refund or payment call: money moves twice. `GATEWAY_UNREACHABLE` means "ask status()".
- Only `paid` is paid. PayU's `pending` / `initiated` are pending.
- PayU refund and dispute webhooks are unsigned: refunds are confirmed with `refundStatus` before being trusted (payu/index.js `parseWebhook`); disputes stay `verified: false`.
- Payment-link webhooks are signed with the CLIENT SECRET, other payments with the SALT (`answers.signedPayment` tries both).
- UNCONFIRMED until the live test runs: where PayU's intent answer keeps `intentURIData` (`answers.findIntent` searches), and that `cancel_refund_transaction` uses the standard `key|command|var1|salt` hash.
- UPI Collect is gone (NPCI, 28 Feb 2026): do not add it. Cards by API need PCI-DSS: do not add them.

- Never open the webhook's gateway once at boot: keys and mode change on the page. Never accept the other mode's signature: a test payment would mark a live order paid.

## Tests

`npm test`. `options.test.js` makes and drops its own Postgres database (needs local Postgres). `payu.live.test.js` needs `PAYU_TEST_KEY`, `PAYU_TEST_SALT` (+ `PAYU_TEST_CLIENT_ID`, `PAYU_TEST_CLIENT_SECRET`, `PAYU_TEST_MERCHANT_ID` for links), loaded by the gate from `~/.xeplr/test-databases.env`.
