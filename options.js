// @xeplr/payments/options — the app's payment options, kept in its database
// and set on the Payment options page (@xeplr/ui-payments). Separate from
// '@xeplr/payments' so the gateways stay free of any database.
//
// The host:
//   1. runs migrationsDir in its own database and authMigrationsDir in its auth
//      database (XEPLR_AUTH_MIGRATIONS), and binds its models (@xeplr/db);
//   2. spreads requiredEnv into env.required.js (keys are sealed with it);
//   3. mounts router({ requireApi }) under e.g. /api/payments, catalog beside it,
//      and webhooks({ receive }) at the same place: the addresses the page shows;
//   4. pays with `await options.open()` (the default) or `options.open('payu')`.
var path = require('path');
var store = require('./lib/options/store');
var routes = require('./lib/options/router');

module.exports = {
  open: store.open,
  list: store.list,
  save: store.save,
  test: store.test,
  router: routes.router,
  webhooks: require('./lib/options/webhooks').webhooks,
  webhooksCatalog: require('./lib/options/catalog').webhooks,
  API: routes.API,
  catalog: require('./lib/options/catalog'),
  PaymentOption: store.PaymentOption,
  requiredEnv: ['ENCRYPTION_KEY'],
  migrationsDir: path.join(__dirname, 'migrations'),
  authMigrationsDir: path.join(__dirname, 'migrations-auth')
};
