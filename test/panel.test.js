'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const G = require('../lib/gemini');
const P = require('../public/js/planner.js');
const { TIPS, createServer } = require('../server');

const SECRET = 'AIzaPANELSECRET0123456789abcdef';
const plan = () => P.computePlan(P.demoInput(), TIPS, {});
const reply = (obj) => async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }) });

test('panel: no key set shows Gemini not called, with no key or env content', async () => {
  const out = await G.explain(plan(), { apiKey: '' });
  assert.equal(out.debug.prompt, null);
  assert.equal(out.debug.verdict, 'Gemini not called, template text shown');
  assert.ok(!JSON.stringify(out).includes(SECRET));
});

test('panel: a passing reply shows the prompt, the raw reply and the plain pass verdict', async () => {
  const out = await G.explain(plan(), {
    apiKey: SECRET,
    fetchImpl: reply({ en: 'Car trips go from 3 to 2.', hi: 'कार यात्राएँ 3 से 2।' }),
  });
  assert.equal(out.source, 'gemini');
  assert.equal(out.debug.verdict, 'Passed: every number matches the receipt');
  assert.match(out.debug.prompt, /"receipt"/);
  assert.match(out.debug.rawReply, /Car trips go from 3 to 2/);
});

test('panel: the prompt holds only the routine and receipt, never the key or environment', async () => {
  const out = await G.explain(plan(), { apiKey: SECRET, fetchImpl: reply({ en: 'x 3', hi: 'y 2' }) });
  const prompt = out.debug.prompt;
  assert.ok(!prompt.includes(SECRET), 'key not in prompt');
  for (const banned of ['GEMINI_API_KEY', 'DATAGOV', 'process.env', 'smogshift', 'C:\\', '/home/', 'node_modules', 'lib/gemini']) {
    assert.ok(!prompt.includes(banned), 'prompt must not contain ' + banned);
  }
  assert.match(prompt, /School drop/, 'fixed routine item included');
  assert.match(prompt, /Evening park walk/, 'flexible routine item included');
});

test('panel: a rejected reply gives the plain rejection with the reason', async () => {
  const out = await G.explain(plan(), { apiKey: SECRET, fetchImpl: reply({ en: 'Saves 99 trips.', hi: 'ठीक है।' }) });
  assert.equal(out.source, 'template');
  assert.match(out.debug.verdict, /^Rejected: number not in the receipt, template text shown$/);
});

test('panel: a failed call shows a plain no-reply verdict and no key', async () => {
  const out = await G.explain(plan(), {
    apiKey: SECRET,
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({ error: { status: 'NOT_FOUND', message: 'model not found' } }) }),
  });
  assert.equal(out.debug.rawReply, null);
  assert.match(out.debug.verdict, /^No reply: model not found, template text shown$/);
  assert.ok(!JSON.stringify(out).includes(SECRET));
});

test('sample guard: a claimed number the receipt lacks is rejected by the real guard', () => {
  const s = G.sampleGuard(plan());
  assert.equal(s.passed, false);
  assert.equal(s.verdict, 'Sample bad reply · Rejected: number not in the receipt · template text shown');
  assert.match(s.sample.en, /5 fewer car trips/);
});

test('sample guard endpoint returns the same verdict and never touches the real explanation', async () => {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/sample-guard`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ input: P.demoInput(), accepted: {} }),
    });
    const body = await res.json();
    assert.equal(body.verdict, 'Sample bad reply · Rejected: number not in the receipt · template text shown');
    assert.equal(body.passed, false);
  } finally {
    server.close();
  }
});

test('UI: the sample is labelled as a sample and the panel is collapsed by default', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  assert.ok(app.includes('<details class="gem-panel">'), 'panel is a details element');
  assert.ok(!/<details class="gem-panel" open/.test(app), 'panel is not open by default');
  assert.ok(app.includes('See the guard on a sample bad reply'));
  assert.ok(app.includes('SAMPLE · not the real reply'));
});

test('UI: no "tonight" wording in the interface strings', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  const uiLines = app.split('\n').filter((l) => !l.trim().startsWith('//'));
  assert.ok(!uiLines.some((l) => /tonight/i.test(l)), 'a UI string still says tonight');
});
