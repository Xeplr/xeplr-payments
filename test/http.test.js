// The network helper on a real HTTP server: forms and JSON sent, JSON or text
// back, 5xx and no answer are UNREACHABLE, the caller's stop is STOPPED.
var { test, before, after } = require('node:test');
var assert = require('node:assert/strict');
var http = require('node:http');
var { request } = require('../lib/http');

var server, base, closed, seen = [];
before(async function() {
  server = http.createServer(function(req, res) {
    var chunks = [];
    req.on('data', function(c) { chunks.push(c); });
    req.on('end', function() {
      seen.push({ method: req.method, type: req.headers['content-type'], body: Buffer.concat(chunks).toString(), auth: req.headers.authorization });
      if (req.url === '/json') { res.setHeader('content-type', 'application/json'); return res.end('{"ok":true}'); }
      if (req.url === '/text') return res.end('plain words');
      if (req.url === '/empty') return res.end();
      if (req.url === '/down') { res.statusCode = 502; return res.end('bad gateway'); }
      if (req.url === '/slow') return setTimeout(function() { res.end('late'); }, 2000);
      res.statusCode = 404; res.end('{"error":"none"}');
    });
  });
  await new Promise(function(r) { server.listen(0, '127.0.0.1', r); });
  base = 'http://127.0.0.1:' + server.address().port;
  closed = await closedPort();
});

/** A port that was free a moment ago: nobody answers there. */
function closedPort() {
  return new Promise(function(r) { var s = http.createServer().listen(0, '127.0.0.1', function() { var port = s.address().port; s.close(function() { r(port); }); }); });
}
after(function() { server.closeAllConnections(); server.close(); });

test('a form and a JSON body are sent as such; JSON answers are read, text kept as text', async function() {
  seen = [];
  var a = await request(base + '/json', { form: { a: '1', b: 'x y' }, gateway: 'G' });
  var b = await request(base + '/text', { json: { c: 2 }, headers: { authorization: 'Bearer t' }, gateway: 'G' });
  var c = await request(base + '/empty', { gateway: 'G' });
  assert.deepEqual([a.status, a.body], [200, { ok: true }]);
  assert.deepEqual([b.body, b.text, c.body], [null, 'plain words', null]);
  assert.deepEqual(seen.map(function(s) { return [s.method, s.type, s.body]; }), [['POST', 'application/x-www-form-urlencoded', 'a=1&b=x+y'], ['POST', 'application/json', '{"c":2}'], ['GET', undefined, '']]);
  assert.equal(seen[1].auth, 'Bearer t');
  assert.equal((await request(base + '/nothing', { gateway: 'G' })).status, 404, 'a 4xx is the gateway\'s answer, read by its file');
});

test('5xx, no answer in time, or nobody there: GATEWAY_UNREACHABLE', async function() {
  await assert.rejects(request(base + '/down', { gateway: 'G' }), function(e) { return e.code === 'GATEWAY_UNREACHABLE' && e.httpStatus === 502 && e.raw === 'bad gateway'; });
  await assert.rejects(request(base + '/slow', { gateway: 'G', timeoutMs: 100 }), function(e) { return e.code === 'GATEWAY_UNREACHABLE' && /did not answer in time/.test(e.message); });
  await assert.rejects(request('http://127.0.0.1:' + closed + '/x', { gateway: 'G' }), function(e) { return e.code === 'GATEWAY_UNREACHABLE' && /could not be reached: ECONNREFUSED/.test(e.message); });
  await assert.rejects(request('http://127.0.0.1:1/x', { gateway: 'G' }), function(e) { return /could not be reached: bad port/.test(e.message); }, 'a port fetch refuses: its own words');
});

test('the caller\'s stop: STOPPED', async function() {
  var c = new AbortController();
  setTimeout(function() { c.abort(); }, 50);
  await assert.rejects(request(base + '/slow', { gateway: 'G', signal: c.signal }), function(e) { return e.code === 'STOPPED'; });
});
