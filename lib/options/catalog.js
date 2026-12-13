// What the payment options' router serves, by group — for the app that mounts
// it (@xeplr/base-apis: routes: { '/api/payments': { router, catalog } }).
// Every route lib/options/router.js serves is here, and nothing else:
// test/options.test.js lists the real router and fails when they differ.
// The rows are in migrations-auth/payments_0001_access.sql: Super Admin only.
var catalog = {
  source: '@xeplr/payments',
  groups: ['payments:view', 'payments:manage'],
  routes: [
    { method: 'GET', path: '/options', group: 'payments:view', label: 'List payment options' },
    { method: 'PATCH', path: '/options/:gateway', group: 'payments:manage', label: 'Save payment options' },
    { method: 'POST', path: '/options/:gateway/test', group: 'payments:manage', label: 'Test payment keys' }
  ],
  menus: [
    { name: 'Payment options', group: 'payments:view' }
  ]
};

// The webhook addresses (lib/options/webhooks.js): PUBLIC, the gateway calls
// them; the gateway's signature is the check. Row: migrations-auth/payments_0002_webhooks.sql.
catalog.webhooks = {
  source: '@xeplr/payments',
  groups: [],
  routes: [{ method: 'POST', path: '/:gateway/webhook', public: true, label: 'Payment webhook' }],
  menus: []
};

module.exports = catalog;
