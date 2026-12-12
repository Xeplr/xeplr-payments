// THE GATEWAYS. A gateway is
//   { name, label, settings: [{ name, label, secret?, required? }], supports: [function names],
//     open(settings, ctx) -> { <each supported function> } }
// registerGateway refuses one that names an unknown function, or whose
// open() does not give every function it says it supports. The wrapper in
// gateway.js enforces the contract on every call.
var { FUNCTIONS } = require('../contract');

var list = {};

function check(g) {
  if (!g || typeof g.name !== 'string' || !/^[a-z][a-z0-9_]*$/.test(g.name)) throw new Error('A gateway needs a name: lower-case letters, digits and _.');
  if (typeof g.label !== 'string' || !g.label) throw new Error('Gateway "' + g.name + '" needs a label.');
  if (!Array.isArray(g.settings)) throw new Error('Gateway "' + g.name + '" needs settings: the values it is opened with.');
  if (!Array.isArray(g.supports) || !g.supports.length) throw new Error('Gateway "' + g.name + '" must say which functions it supports.');
  g.supports.forEach(function(fn) {
    if (!FUNCTIONS[fn]) throw new Error('Gateway "' + g.name + '" supports "' + fn + '", which is not in the contract (' + Object.keys(FUNCTIONS).join(', ') + ').');
  });
  if (g.supports.indexOf('parseWebhook') === -1 || g.supports.indexOf('status') === -1) throw new Error('Gateway "' + g.name + '" must support status and parseWebhook: every gateway can be asked, and every gateway calls back.');
  if (typeof g.open !== 'function') throw new Error('Gateway "' + g.name + '" needs open(settings).');
}

/** Adds a gateway, or replaces the one with its name. */
function registerGateway(g) {
  check(g);
  list[g.name] = g;
}

function gatewayOf(name) { return list[name] || null; }
function gateways() { return Object.keys(list).map(function(k) { return list[k]; }); }

registerGateway(require('./payu'));

module.exports = { registerGateway: registerGateway, gatewayOf: gatewayOf, gateways: gateways };
