'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../lib/gemini');
const L = require('../lib/live');
const P = require('../public/js/planner.js');
const { TIPS } = require('../server');
const R = require('../lib/readings');

const plan = () => P.computePlan(P.demoInput(), TIPS, {});
const fetchReturning = (text) => async () => ({
  ok: true,
  json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }),
});

test('guard passes a reply that uses only receipt numbers', () => {
  const allowed = G.allowedNumbers(plan());
  const r = G.guard('Car trips go from 3 to 2, and outdoor minutes from 30 to 0.', allowed);
  assert.equal(r.ok, true);
});

test('guard discards a reply with an extra number', () => {
  const allowed = G.allowedNumbers(plan());
  const r = G.guard('Outdoor minutes fall by 45 today.', allowed);
  assert.equal(r.ok, false);
  assert.match(r.reason, /extra-number:45/);
});

test('guard discards a health claim even when numbers are fine', () => {
  const allowed = G.allowedNumbers(plan());
  assert.equal(G.guard('This protects your lungs and lowers PM2.5.', allowed).ok, false);
  assert.equal(G.guard('Fewer trips means better health.', allowed).ok, false);
  assert.equal(G.guard('इससे फेफड़े सुरक्षित रहते हैं।', allowed).ok, false);
});

test('Gemini reply with an extra number falls back to the template', async () => {
  const out = await G.explain(plan(), {
    apiKey: 'test-key',
    fetchImpl: fetchReturning(JSON.stringify({ en: 'Saves 99 trips.', hi: 'ठीक है।' })),
  });
  assert.equal(out.source, 'template');
  assert.match(out.en, /Car trips: 3 → 2/);
  assert.match(out.note, /extra-number/);
});

test('Gemini reply with a health claim falls back to the template', async () => {
  const out = await G.explain(plan(), {
    apiKey: 'test-key',
    fetchImpl: fetchReturning(JSON.stringify({ en: 'Your health improves.', hi: 'ठीक है।' })),
  });
  assert.equal(out.source, 'template');
});

test('a clean Gemini reply is used', async () => {
  const out = await G.explain(plan(), {
    apiKey: 'test-key',
    fetchImpl: fetchReturning(JSON.stringify({ en: 'School drop stays fixed. Car trips go from 3 to 2.', hi: 'स्कूल ड्रॉप तय है। कार यात्राएँ 3 से 2।' })),
  });
  assert.equal(out.source, 'gemini');
});

test('no key: template text is used', async () => {
  const out = await G.explain(plan(), { apiKey: '' });
  assert.equal(out.source, 'template');
  assert.match(out.hi, /तय गतिविधियाँ/);
});

test('network failure on Gemini falls back to template', async () => {
  const out = await G.explain(plan(), {
    apiKey: 'k',
    fetchImpl: async () => {
      throw new Error('offline');
    },
  });
  assert.equal(out.source, 'template');
});

test('follow-up answer is guarded too', async () => {
  const out = await G.ask('Does this improve my health?', plan(), { apiKey: '' });
  assert.equal(out.source, 'template');
  assert.match(out.en, /does not measure health/);
  const bad = await G.ask('How many trips?', plan(), {
    apiKey: 'k',
    fetchImpl: fetchReturning(JSON.stringify({ en: 'Seven trips.', hi: 'सात।' })),
  });
  assert.equal(bad.source, 'template');
});

// ---------- Live mode ----------
const liveBody = (lastUpdate) => ({
  records: [
    { station: 'DTU', agency: 'CPCB', latitude: '28.75', longitude: '77.11', pollutant_avg: '423', pollutant_min: '325', pollutant_max: '500', last_update: lastUpdate },
    { station: 'Tikri Kalan', agency: 'DPCC', latitude: '28.67', longitude: '76.98', pollutant_avg: 'NA', pollutant_min: 'NA', pollutant_max: 'NA', last_update: lastUpdate },
  ],
});
const liveFetch = (body, status = 200) => async () => ({ ok: status === 200, status, json: async () => body });

test('live: fresh data is accepted', async () => {
  const now = Date.parse('2026-12-05T14:30:00+05:30');
  const r = await L.fetchLive({ apiKey: 'k', fetchImpl: liveFetch(liveBody('05-12-2026 14:00:00')), now });
  assert.equal(r.ok, true);
  assert.equal(r.stations[0].avg, 423);
});

test('live: data over 2 hours old is stale', async () => {
  const now = Date.parse('2026-12-05T20:30:00+05:30');
  const r = await L.fetchLive({ apiKey: 'k', fetchImpl: liveFetch(liveBody('05-12-2026 20:00:00')), now });
  assert.equal(r.ok, true, 'fresh');
  const old = await L.fetchLive({ apiKey: 'k', fetchImpl: liveFetch(liveBody('05-12-2026 17:00:00')), now });
  assert.equal(old.ok, false);
  assert.equal(old.reason, 'stale');
});

test('live: HTTP failure, network error or no key all fall back', async () => {
  assert.equal((await L.fetchLive({ apiKey: 'k', fetchImpl: liveFetch({}, 500) })).ok, false);
  assert.equal(
    (await L.fetchLive({ apiKey: 'k', fetchImpl: async () => { throw new Error('dns'); } })).ok,
    false,
  );
  assert.equal((await L.fetchLive({ apiKey: '' })).reason, 'no-key');
});

test('live failure shows the stale label and the replay values', async () => {
  const { loadReadings } = require('../server');
  const out = await loadReadings('rohini', true, { apiKey: 'k', fetchImpl: liveFetch({}, 503) });
  assert.equal(out.liveStatus, 'Live data unavailable / stale');
  assert.equal(out.label, 'Recorded replay · CPCB feed · 5 Dec 2026, 8:00 PM IST');
  const dtu = out.stations.find((s) => s.station === 'DTU');
  assert.equal(dtu.avg, 423);
});

test('IST timestamps parse with the +05:30 offset', () => {
  assert.equal(L.parseIst('05-12-2026 20:00:00'), Date.parse('2026-12-05T20:00:00+05:30'));
  assert.equal(L.parseIst('bad'), null);
});

test('replay readings are not affected by a live request', () => {
  assert.equal(R.loadReplay().length, 11);
});
