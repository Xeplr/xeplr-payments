-- payments_0002_webhooks.sql (@xeplr/payments) — the webhook addresses the
-- Payment options page shows (lib/options/webhooks.js). Insert-if-absent.
--
-- PUBLIC, on purpose: PayU (or any gateway) calls it, nobody is signed in.
-- A call is trusted only after the gateway's own check — its signature, made
-- with the keys saved on the page, or the gateway asked (refunds) — so no role
-- is needed to reach it.
INSERT INTO "apis" (id, name, "apiGroup", "isPublic", "isActive", "mtId1", "recordCreatedDate", "recordModifiedDate")
SELECT encode(gen_random_bytes(12), 'hex'), 'Payment webhook', 'payments:webhook', true, true, '*', now(), now()
WHERE NOT EXISTS (SELECT 1 FROM "apis" a WHERE a."apiGroup" = 'payments:webhook' AND a.name = 'Payment webhook');
