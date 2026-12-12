// @xeplr/payments — one contract for payment gateways (PayU first), API only:
// payment links, UPI intent, status, refunds, webhooks. README.md; map CLAUDE.md.
var contract = require('./lib/contract');
var { gateway } = require('./lib/gateway');
var gateways = require('./lib/gateways');
var { PaymentError, CODES } = require('./lib/errors');
var { createWebhook } = require('./lib/webhook');

module.exports = {
  gateway: gateway,
  createWebhook: createWebhook,
  registerGateway: gateways.registerGateway,
  gateways: gateways.gateways,
  gatewayOf: gateways.gatewayOf,
  PaymentError: PaymentError,
  ERROR_CODES: CODES,
  FUNCTIONS: contract.FUNCTIONS,
  PAYMENT_STATUSES: contract.PAYMENT_STATUSES,
  REFUND_STATUSES: contract.REFUND_STATUSES,
  LINK_STATUSES: contract.LINK_STATUSES,
  EVENT_TYPES: contract.EVENT_TYPES
};
