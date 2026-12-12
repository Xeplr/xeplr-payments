-- payments_0001_payment_options.sql (@xeplr/payments) — the app's payment
-- gateways and their keys: ONE row per gateway (payu, phonepe, razorpay), for
-- the whole app (not per company). Named for this package so it never
-- collides with an app's own migrations in the one ledger. IF NOT EXISTS:
-- safe to run again.
--
-- Each mode keeps its own keys: plain values in "valuesTest"/"valuesLive",
-- secrets sealed with ENCRYPTION_KEY in "secretsTest"/"secretsLive" (+ salt).
-- A secret is never sent to a browser. "mode" says which keys the app uses.
CREATE TABLE IF NOT EXISTS "payment_options" (
  "id"                 varchar(25) PRIMARY KEY,
  "gateway"            varchar(30) NOT NULL,
  "enabled"            boolean NOT NULL DEFAULT false,
  "isDefault"          boolean NOT NULL DEFAULT false,
  "mode"               varchar(10) NOT NULL DEFAULT 'test' CHECK ("mode" IN ('test', 'live')),
  "valuesTest"         jsonb,
  "valuesLive"         jsonb,
  "secretsTest"        text,
  "saltTest"           varchar(50),
  "secretsLive"        text,
  "saltLive"           varchar(50),
  "checkedTest"        jsonb,
  "checkedLive"        jsonb,
  "isActive"           boolean DEFAULT true,
  "mtId1"              varchar(25),
  "mtId2"              varchar(25),
  "mtId3"              varchar(25),
  "mtId4"              varchar(25),
  "recordCreatedDate"  timestamp DEFAULT now(),
  "recordModifiedDate" timestamp DEFAULT now(),
  "recordCreatedBy"    varchar(25),
  "recordModifiedBy"   varchar(25)
);

CREATE UNIQUE INDEX IF NOT EXISTS "payment_options_gateway" ON "payment_options" ("gateway");
-- At most one default.
CREATE UNIQUE INDEX IF NOT EXISTS "payment_options_one_default" ON "payment_options" ("isDefault") WHERE "isDefault";
