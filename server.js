'use strict';
// SmogShift server. No dependencies: Node's built-in http, plus a tiny .env loader.
const http = require('http');
const fs = require('fs');
const path = require('path');

const readings = require('./lib/readings');
const live = require('./lib/live');
const gemini = require('./lib/gemini');
const planner = require('./public/js/planner.js');

function loadEnv(file = path.join(__dirname, '.env')) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

const TIPS = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'indoor_tips.json'), 'utf8'));
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function send(res, status, body, type = 'application/json; charset=utf-8') {
  const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 200000) reject(new Error('too-large'));
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (e) {
        reject(new Error('bad-json'));
      }
    });
    req.on('error', reject);
  });
}

function staticFile(res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const file = path.normalize(path.join(__dirname, 'public', rel));
  if (!file.startsWith(path.join(__dirname, 'public'))) return send(res, 403, { error: 'forbidden' });
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, { error: 'not found' });
    send(res, 200, buf, MIME[path.extname(file)] || 'application/octet-stream');
  });
}

// Loads readings: live when asked and possible, otherwise the replay with a clear label.
async function loadReadings(areaId, wantLive, opts = {}) {
  const replay = readings.loadReplay();
  if (!wantLive) return { ...readings.readingsPayload(replay, areaId), liveRequested: false };
  const result = await live.fetchLive({ apiKey: process.env.DATAGOV_API_KEY, ...opts });
  if (result.ok) {
    return {
      ...readings.readingsPayload(result.stations, areaId),
      label: `Live data · CPCB feed · updated ${result.updatedAt}`,
      mode: 'live',
      liveRequested: true,
      updatedAt: result.updatedAt,
    };
  }
  return {
    ...readings.readingsPayload(replay, areaId),
    liveRequested: true,
    liveStatus: live.STALE_TEXT,
    liveReason: result.reason,
  };
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  if (req.method === 'GET' && p === '/api/readings') {
    const area = url.searchParams.get('area') || 'rohini';
    const wantLive = url.searchParams.get('live') === '1';
    return send(res, 200, await loadReadings(area, wantLive));
  }
  if (req.method === 'GET' && p === '/api/config') {
    return send(res, 200, {
      liveAvailable: !!process.env.DATAGOV_API_KEY,
      geminiAvailable: !!process.env.GEMINI_API_KEY,
      model: gemini.MODEL,
    });
  }
  if (req.method === 'GET' && p === '/api/tips') return send(res, 200, TIPS);

  if (req.method === 'POST' && p === '/api/plan') {
    const body = await readBody(req);
    return send(res, 200, planner.computePlan(body.input || {}, TIPS, body.accepted || {}));
  }
  if (req.method === 'POST' && p === '/api/explain') {
    const body = await readBody(req);
    const plan = planner.computePlan(body.input || {}, TIPS, body.accepted || {});
    const out = await gemini.explain(plan, { apiKey: process.env.GEMINI_API_KEY });
    return send(res, 200, out);
  }
  if (req.method === 'POST' && p === '/api/ask') {
    const body = await readBody(req);
    const plan = planner.computePlan(body.input || {}, TIPS, body.accepted || {});
    const out = await gemini.ask(String(body.question || ''), plan, { apiKey: process.env.GEMINI_API_KEY });
    return send(res, 200, out);
  }
  // Runs the real guard on a fixed sample bad reply. Never replaces the real explanation.
  if (req.method === 'POST' && p === '/api/sample-guard') {
    const body = await readBody(req);
    const plan = planner.computePlan(body.input || {}, TIPS, body.accepted || {});
    return send(res, 200, gemini.sampleGuard(plan));
  }
  // One tiny Gemini call. Returns Google's status and message, never the key.
  if (req.method === 'GET' && p === '/api/health/gemini') {
    const key = gemini.cleanKey(process.env.GEMINI_API_KEY);
    const model = gemini.MODEL;
    if (!key) {
      return send(res, 200, { ok: false, model, httpStatus: null, googleStatus: null, googleMessage: null, reason: 'GEMINI_API_KEY is not set' });
    }
    try {
      await gemini.callGemini({ apiKey: key, prompt: 'Reply with JSON {"ok": "yes"}' });
      return send(res, 200, { ok: true, model, httpStatus: 200, googleStatus: 'OK', googleMessage: null, reason: 'working' });
    } catch (err) {
      console.error(`[gemini-health] model=${model} http=${err.httpStatus || '-'} status=${err.googleStatus || '-'} message=${err.googleMessage || '-'}`);
      return send(res, 200, {
        ok: false,
        model,
        httpStatus: err.httpStatus ?? null,
        googleStatus: err.googleStatus ?? null,
        googleMessage: err.googleMessage ?? null,
        reason: err.reason || 'network error',
      });
    }
  }
  if (req.method === 'GET') return staticFile(res, p);
  return send(res, 405, { error: 'method not allowed' });
}

function createServer() {
  return http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      const status = err.message === 'bad-json' ? 400 : err.message === 'too-large' ? 413 : 500;
      send(res, status, { error: err.message });
    });
  });
}

if (require.main === module) {
  loadEnv();
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, () => {
    console.log(`SmogShift running at http://localhost:${port}`);
  });
}

module.exports = { createServer, loadEnv, loadReadings, TIPS };
