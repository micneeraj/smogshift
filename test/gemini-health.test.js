'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../lib/gemini');
const P = require('../public/js/planner.js');
const { TIPS, createServer } = require('../server');

const plan = () => P.computePlan(P.demoInput(), TIPS, {});
const KEY = 'AIzaTESTKEY0123456789abcdefghij';

function errorFetch(status, body, seen) {
  return async (url, opts) => {
    if (seen) seen.push({ url, opts });
    return { ok: false, status, json: async () => body };
  };
}

test('key is trimmed of spaces and line breaks', () => {
  assert.equal(G.cleanKey(`  ${KEY}\r\n`), KEY);
  assert.equal(G.cleanKey(`${KEY}\n`), KEY);
  assert.equal(G.cleanKey(undefined), '');
});

test('key goes in the x-goog-api-key header, never in the URL', async () => {
  const seen = [];
  await G.callGemini({ apiKey: ` ${KEY}\n`, prompt: 'hi', fetchImpl: errorFetch(400, { error: { message: 'x' } }, seen) }).catch(() => {});
  const { url, opts } = seen[0];
  assert.equal(url, `https://generativelanguage.googleapis.com/v1beta/models/${G.MODEL}:generateContent`);
  assert.ok(!url.includes(KEY), 'key must not be in the URL');
  assert.equal(opts.headers['x-goog-api-key'], KEY, 'header carries the trimmed key');
});

test('redact removes the key from any text', () => {
  assert.equal(G.redact(`bad key ${KEY} here`, KEY), 'bad key [KEY] here');
});

test('API key not valid maps to a short reason and the key is not in the error', async () => {
  const msg = `API key not valid. Please pass a valid API key. (${KEY})`;
  await assert.rejects(
    G.callGemini({ apiKey: KEY, prompt: 'hi', fetchImpl: errorFetch(400, { error: { code: 400, status: 'INVALID_ARGUMENT', message: msg } }) }),
    (err) => {
      assert.equal(err.httpStatus, 400);
      assert.equal(err.googleStatus, 'INVALID_ARGUMENT');
      assert.equal(err.reason, 'API key not valid');
      assert.ok(!err.googleMessage.includes(KEY));
      assert.ok(!err.message.includes(KEY));
      return true;
    },
  );
});

test('location message maps to "location not supported"', async () => {
  await assert.rejects(
    G.callGemini({ apiKey: KEY, prompt: 'hi', fetchImpl: errorFetch(400, { error: { status: 'FAILED_PRECONDITION', message: 'User location is not supported for the API use.' } }) }),
    (err) => err.reason === 'location not supported',
  );
});

test('reasons for common statuses', () => {
  assert.equal(G.reasonFor(403, 'PERMISSION_DENIED', 'denied'), 'API not enabled or key lacks access');
  assert.equal(G.reasonFor(429, 'RESOURCE_EXHAUSTED', 'quota'), 'rate limit or quota reached');
  assert.equal(G.reasonFor(503, null, null), 'Gemini is busy, try again');
  assert.equal(G.reasonFor(500, null, null), 'Gemini error 500');
});

test('explain on a 400 shows the reason in the note and logs without the key', async () => {
  const logs = [];
  const orig = console.error;
  console.error = (...a) => logs.push(a.join(' '));
  try {
    const out = await G.explain(plan(), {
      apiKey: KEY,
      fetchImpl: errorFetch(400, { error: { status: 'INVALID_ARGUMENT', message: 'API key not valid.' } }),
    });
    assert.equal(out.source, 'template');
    assert.equal(out.note, 'Gemini unavailable: API key not valid');
    assert.equal(out.httpStatus, 400);
    assert.equal(out.googleStatus, 'INVALID_ARGUMENT');
    assert.ok(logs.some((l) => l.includes('http=400') && l.includes('status=INVALID_ARGUMENT')));
    assert.ok(!logs.join('\n').includes(KEY));
    assert.ok(!JSON.stringify(out).includes(KEY));
  } finally {
    console.error = orig;
  }
});

test('health endpoint reports missing key without calling Google, and never echoes a key', async () => {
  const saved = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/health/gemini`);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.model, G.MODEL);
    assert.equal(body.httpStatus, null);
    assert.equal(body.reason, 'GEMINI_API_KEY is not set');
    assert.deepEqual(Object.keys(body).sort(), ['googleMessage', 'googleStatus', 'httpStatus', 'model', 'ok', 'reason']);
  } finally {
    server.close();
    if (saved !== undefined) process.env.GEMINI_API_KEY = saved;
  }
});
