'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const P = require('../public/js/planner.js');
const G = require('../lib/gemini');
const { TIPS } = require('../server');

const demo = () => P.demoInput();
const latinAllowed = ['School', 'drop', 'Evening', 'park', 'walk', 'Pharmacy', 'run', 'Sabzi', 'mandi', 'km', 'HEPA', 'AC', 'LPG', 'PM2.5'];

// Strips allowed names and units, then reports any Latin letters left in a Hindi string.
function stripAllowed(text) {
  let t = text;
  for (const w of latinAllowed) t = t.split(w).join(' ');
  return t;
}

test('fixed line is built from the routine, not hardcoded', () => {
  const plan = P.computePlan(demo(), TIPS, {});
  assert.equal(plan.fixedLine.en, 'Fixed items stay as they are: School drop.');
  assert.match(plan.fixedLine.hi, /School drop/);
  const input = demo();
  input.activities = input.activities.filter((a) => a.kind !== 'fixed');
  const none = P.computePlan(input, TIPS, {});
  assert.equal(none.fixedLine.en, 'No fixed items in this routine.');
});

test('no hardcoded "stays fixed" or "School drop is fixed" text in app code', () => {
  const roots = ['lib', 'public/js', 'server.js'].map((p) => path.join(__dirname, '..', p));
  const files = [];
  const walk = (f) => {
    if (fs.statSync(f).isDirectory()) fs.readdirSync(f).forEach((c) => walk(path.join(f, c)));
    else files.push(f);
  };
  roots.forEach(walk);
  for (const f of files.filter((f) => /\.(js|html)$/.test(f))) {
    const txt = fs.readFileSync(f, 'utf8');
    assert.ok(!/School drop is fixed|stays fixed/.test(txt), 'hardcoded fixed line in ' + f);
  }
});

test('receipt differences are written in plain words', () => {
  const r = P.computePlan(demo(), TIPS, {}).receipt;
  assert.deepEqual(r.lines.en, ['1 fewer car trip', '3 km less driving', '30 fewer outdoor minutes']);
  assert.deepEqual(r.lines.hi, ['1 कार यात्रा कम', '3 km कम ड्राइविंग', '30 बाहर के मिनट कम']);
});

test('plural and zero differences read correctly', () => {
  const none = P.receiptLines({ carTrips: 0, kmDriven: 0, outdoorMinutes: 0 });
  assert.deepEqual(none.en, ['No change in car trips', 'no change in km driven', 'no change in outdoor minutes']);
  const two = P.receiptLines({ carTrips: -2, kmDriven: 2, outdoorMinutes: 5 });
  assert.deepEqual(two.en, ['2 fewer car trips', '2 km more driving', '5 more outdoor minutes']);
});

test('no double full stops or doubled Hindi stops in any generated text', () => {
  const plan = P.computePlan(demo(), TIPS, {});
  const tmpl = G.templateExplain({ ...plan, changes: plan.changes.map((c) => ({ ...c, accepted: true })), tipsPicked: [{ title: 'x', titleHi: 'y' }] });
  const all = [
    ...plan.changes.flatMap((c) => [c.title, c.detail, c.titleHi, c.detailHi]),
    plan.fixedLine.en, plan.fixedLine.hi, tmpl.en, tmpl.hi, ...plan.receipt.lines.en, ...plan.receipt.lines.hi,
  ];
  for (const s of all) {
    assert.ok(!/\.\./.test(s), 'double full stop: ' + s);
    assert.ok(!/।।|।\./.test(s), 'double Hindi stop: ' + s);
  }
});

test('template Hindi is fully Hindi: no English words beyond names and units', () => {
  const plan = P.computePlan(demo(), TIPS, {});
  const tmpl = G.templateExplain({ ...plan, changes: plan.changes.map((c) => ({ ...c, accepted: true })), tipsPicked: [] });
  assert.ok(/[ऀ-ॿ]/.test(tmpl.hi));
  assert.equal(/[A-Za-z]/.test(stripAllowed(tmpl.hi)), false, 'English left in Hindi: ' + tmpl.hi);
});

test('every Hindi tip and change title is Devanagari', () => {
  const plan = P.computePlan(demo(), TIPS, {});
  for (const c of plan.changes) {
    assert.ok(/[ऀ-ॿ]/.test(c.titleHi), c.id);
    assert.ok(/[ऀ-ॿ]/.test(c.detailHi), c.id);
    assert.equal(/[A-Za-z]/.test(stripAllowed(c.titleHi + c.detailHi)), false, c.id);
  }
});

test('tips are not picked by default and never change receipt numbers', () => {
  const plan = P.computePlan(demo(), TIPS, {});
  const tips = plan.changes.filter((c) => c.group === 'indoor-hack' || c.group === 'sustainable');
  assert.ok(tips.length > 0);
  assert.ok(tips.every((c) => c.accepted === false));
  assert.deepEqual(plan.tipsPicked, []);
  const picked = P.computePlan(demo(), TIPS, { 'tip-windows-shut': true, 'tip-wet-mop': true });
  assert.equal(picked.tipsPicked.length, 2);
  assert.deepEqual(picked.receipt.delta, plan.receipt.delta, 'tips leave numbers untouched');
});

test('Hindi guard rejects English sentences and accepts Hindi with allowed names', () => {
  const allowed = G.allowedNumbers(P.computePlan(demo(), TIPS, {}));
  const latin = G.allowedLatin(P.computePlan(demo(), TIPS, {}));
  const bad = G.guard('Car trips go down by 1 today.', allowed, { lang: 'hi', latin });
  assert.equal(bad.ok, false);
  const good = G.guard('Evening park walk घर के अंदर करें। कार यात्राएँ 3 से 2।', allowed, { lang: 'hi', latin });
  assert.equal(good.ok, true, good.reason);
});

test('a Gemini key is never echoed in the note on failure', async () => {
  const secret = 'SECRETKEY-123456';
  const out = await G.explain(P.computePlan(demo(), TIPS, {}), {
    apiKey: secret,
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }),
  });
  assert.equal(out.source, 'template');
  assert.match(out.note, /model not found/);
  assert.equal(out.httpStatus, 404);
  assert.ok(!out.note.includes(secret));
});

test('default model is the first one that answered in the live probe', () => {
  assert.equal(G.MODEL, 'gemini-3.5-flash-lite');
});

test('a Hindi reply with English sentences falls back to Hindi template', async () => {
  const plan = P.computePlan(demo(), TIPS, {});
  const out = await G.explain(plan, {
    apiKey: 'k',
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ en: 'Car trips go from 3 to 2.', hi: 'Car trips go down.' }) }] } }] }),
    }),
  });
  assert.equal(out.source, 'template');
  assert.match(out.note, /hindi-missing|english-in-hindi/);
  assert.ok(/[ऀ-ॿ]/.test(out.hi));
});
