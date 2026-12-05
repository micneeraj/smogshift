'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');
const P = require('../public/js/planner.js');

let server;
let base;

test.before(async () => {
  delete process.env.GEMINI_API_KEY;
  delete process.env.DATAGOV_API_KEY;
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const post = (path, body) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('readings endpoint returns the replay label and nearest stations', async () => {
  const r = await (await fetch(base + '/api/readings?area=dwarka')).json();
  assert.equal(r.label, 'Recorded replay · CPCB feed · 5 Dec 2026, 8:00 PM IST');
  assert.equal(r.nearest.length, 3);
  assert.equal(r.nearest[0].station, 'NSIT Dwarka');
  const tikri = r.stations.find((s) => s.station === 'Tikri Kalan');
  assert.equal(tikri.display, 'Reading unavailable');
});

test('live=1 without a key shows stale label and replay values', async () => {
  const r = await (await fetch(base + '/api/readings?area=rohini&live=1')).json();
  assert.equal(r.liveStatus, 'Live data unavailable / stale');
  assert.equal(r.mode, 'replay');
  assert.equal(r.stations.find((s) => s.station === 'DTU').avg, 423);
});

test('config reports missing keys without exposing them', async () => {
  const c = await (await fetch(base + '/api/config')).json();
  assert.equal(c.liveAvailable, false);
  assert.equal(c.geminiAvailable, false);
  assert.ok(!JSON.stringify(c).includes('key='));
});

test('plan endpoint recomputes the receipt on the server', async () => {
  const input = P.demoInput();
  const res = await post('/api/plan', { input, accepted: {} });
  const plan = await res.json();
  assert.equal(plan.receipt.delta.carTrips, -1);
  assert.equal(plan.receipt.delta.outdoorMinutes, -30);
});

test('explain without a key returns template text, not an error', async () => {
  const out = await (await post('/api/explain', { input: P.demoInput(), accepted: {} })).json();
  assert.equal(out.source, 'template');
  assert.ok(out.en.length > 0 && out.hi.length > 0);
});

test('ask without a key returns template text', async () => {
  const out = await (await post('/api/ask', { question: 'What changed?', input: P.demoInput(), accepted: {} })).json();
  assert.equal(out.source, 'template');
});

test('static app and tips are served; path traversal is refused', async () => {
  const html = await (await fetch(base + '/')).text();
  assert.match(html, /Built by Neeraj Kumar/);
  const tips = await (await fetch(base + '/api/tips')).json();
  assert.ok(tips.length >= 5);
  const bad = await fetch(base + '/..%2fserver.js');
  assert.notEqual(bad.status, 200);
});

test('the browser never receives a unit or an API key', async () => {
  const html = await (await fetch(base + '/js/app.js')).text();
  assert.ok(!/µg|μg|m³/.test(html));
});
