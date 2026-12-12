// gateway(name, settings) — a gateway opened with one merchant's settings,
// every call held to the contract:
//   1. the app's input is checked (contract.checkInput): a wrong amount never reaches a gateway
//   2. a function the gateway does not support is NOT_SUPPORTED, not a crash
//   3. the gateway's answer is checked (contract.checkAnswer): it is in the shared shapes, or CONTRACT
// The same calls work on every gateway; switching gateway is changing a name.
var { PaymentError } = require('./errors');
var contract = require('./contract');
var { gatewayOf, gateways } = require('./gateways');

function settingsProblems(g, settings) {
  return g.settings.filter(function(s) {
    var v = settings[s.name];
    return s.required && (v == null || String(v).trim() === '');
  }).map(function(s) { return s.label || s.name; });
}

/**
 * @param {string} name                      'payu', …
 * @param {object} settings                  the merchant's values, as the gateway's `settings` list names them
 * @param {{ timeoutMs?: number }} [options]
 */
function gateway(name, settings, options) {
  var g = gatewayOf(name);
  if (!g) throw PaymentError('INVALID_INPUT', 'No gateway "' + name + '". There are: ' + gateways().map(function(x) { return x.name; }).join(', ') + '.');
  settings = settings || {};
  var missing = settingsProblems(g, settings);
  if (missing.length) throw PaymentError('INVALID_INPUT', g.label + ' needs: ' + missing.join(', ') + '.', { gateway: name });
  var impl = g.open(settings, { timeoutMs: options && options.timeoutMs });
  g.supports.forEach(function(fn) {
    if (typeof impl[fn] !== 'function') throw PaymentError('CONTRACT', 'Gateway "' + name + '" says it supports ' + fn + '() but open() gave none.', { gateway: name });
  });

  var api = { name: name, label: g.label, supports: g.supports.slice() };
  Object.keys(contract.FUNCTIONS).forEach(function(fn) {
    api[fn] = async function() {
      var args = Array.prototype.slice.call(arguments);
      if (g.supports.indexOf(fn) === -1) throw PaymentError('NOT_SUPPORTED', g.label + ' has no ' + fn + '().', { gateway: name });
      contract.checkInput(fn, args);
      var answer = await impl[fn].apply(impl, args);
      return contract.checkAnswer(name, fn, answer && typeof answer === 'object' ? Object.assign({ gateway: name }, answer) : answer);
    };
  });
  return api;
}

module.exports = { gateway: gateway };
