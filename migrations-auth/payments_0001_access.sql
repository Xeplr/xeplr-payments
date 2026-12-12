-- payments_0001_access.sql (@xeplr/payments) — the Payment options page and
-- its routes (lib/options/router.js). Insert-if-absent: a re-run adds nothing.
--
-- The menu name is the KEY: an app's drawer entry must be EXACTLY
-- 'Payment options'. The apis names match lib/options/router.js's API map.
--
-- SUPER ADMIN ONLY, on purpose. These are the APP's payment keys, one set for
-- every company (the table has no company column): a company's admin
-- changing them would change where every company's customers pay. If an app
-- later gives each company its own keys, that change adds the company admin.
--   payments:view    see which gateways are on, and their non-secret values
--   payments:manage  turn on/off, enter keys, switch to live, Test keys

INSERT INTO "menus" (id, name, "menuGroup", "isPublic", "isActive", "mtId1", "recordCreatedDate", "recordModifiedDate")
SELECT encode(gen_random_bytes(12), 'hex'), 'Payment options', 'payments:view', false, true, '*', now(), now()
WHERE NOT EXISTS (SELECT 1 FROM "menus" WHERE name = 'Payment options');

INSERT INTO "apis" (id, name, "apiGroup", "isPublic", "isActive", "mtId1", "recordCreatedDate", "recordModifiedDate")
SELECT encode(gen_random_bytes(12), 'hex'), name, "group", false, true, '*', now(), now()
FROM (VALUES
  ('List payment options', 'payments:view'),
  ('Save payment options', 'payments:manage'),
  ('Test payment keys', 'payments:manage')
) AS v(name, "group")
WHERE NOT EXISTS (SELECT 1 FROM "apis" a WHERE a."apiGroup" = v."group" AND a.name = v.name);

INSERT INTO "apisRolesMapping" (id, "roleId", "apiId", "isActive", "mtId1", "recordCreatedDate", "recordModifiedDate")
SELECT encode(gen_random_bytes(12), 'hex'), r.id, a.id, true, '*', now(), now()
FROM "roles" r JOIN "apis" a ON a."apiGroup" IN ('payments:view', 'payments:manage')
WHERE r.name = 'Super Admin'
  AND NOT EXISTS (SELECT 1 FROM "apisRolesMapping" m WHERE m."roleId" = r.id AND m."apiId" = a.id);

INSERT INTO "menuRolesMapping" (id, "menuId", "roleId", "isActive", "mtId1", "recordCreatedDate", "recordModifiedDate")
SELECT encode(gen_random_bytes(12), 'hex'), m.id, r.id, true, '*', now(), now()
FROM "roles" r JOIN "menus" m ON m.name = 'Payment options'
WHERE r.name = 'Super Admin'
  AND NOT EXISTS (SELECT 1 FROM "menuRolesMapping" x WHERE x."roleId" = r.id AND x."menuId" = m.id);
