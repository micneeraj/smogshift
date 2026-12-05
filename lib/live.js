'use strict';
// Live mode: the same CPCB resource on data.gov.in, called from the server so the key stays in .env.
// The API only answers from Indian networks. Any failure or data older than 2 hours
// returns a stale result, and the caller falls back to the replay.

const RESOURCE_ID = '3b01bcb8-0b14-4abf-b6f2-c1bfd384ba69';
const MAX_AGE_MS = 2 * 60 * 60 * 1000;
const STALE_TEXT = 'Live data unavailable / stale';

function buildUrl(apiKey) {
  const params = new URLSearchParams({
    'api-key': apiKey,
    format: 'json',
    limit: '1000',
    'filters[pollutant_id]': 'PM2.5',
  });
  return `https://api.data.gov.in/resource/${RESOURCE_ID}?${params.toString()}`;
}

// last_update is "dd-mm-yyyy HH:MM:SS" in IST (+05:30).
function parseIst(text) {
  const m = /^(\d{2})-(\d{2})-(\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(String(text || '').trim());
  if (!m) return null;
  const [, dd, mm, yyyy, hh, mi, ss] = m;
  const ms = Date.parse(`${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}+05:30`);
  return Number.isNaN(ms) ? null : ms;
}

function toStation(rec) {
  const num = (v) => {
    const n = Number(v);
    return v === undefined || v === null || v === '' || Number.isNaN(n) ? null : n;
  };
  const avg = num(rec.pollutant_avg);
  return {
    station: rec.station,
    agency: rec.agency || '',
    latitude: num(rec.latitude),
    longitude: num(rec.longitude),
    avg,
    min: num(rec.pollutant_min),
    max: num(rec.pollutant_max),
    available: avg !== null,
    display: avg === null ? 'Reading unavailable' : String(avg),
    lastUpdate: rec.last_update || null,
  };
}

// Returns { ok: true, mode: 'live', stations, updatedAt } or { ok: false, reason }.
async function fetchLive({ apiKey, fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  if (!apiKey) return { ok: false, reason: 'no-key' };
  let body;
  try {
    const res = await fetchImpl(buildUrl(apiKey), { headers: { accept: 'application/json' } });
    if (!res.ok) return { ok: false, reason: `http-${res.status}` };
    body = await res.json();
  } catch (err) {
    return { ok: false, reason: 'network' };
  }
  const records = Array.isArray(body && body.records) ? body.records : null;
  if (!records || records.length === 0) return { ok: false, reason: 'empty' };

  const stations = records.map(toStation).filter((s) => s.station);
  const times = records.map((r) => parseIst(r.last_update)).filter((t) => t !== null);
  if (times.length === 0) return { ok: false, reason: 'no-timestamp' };
  const newest = Math.max(...times);
  if (now - newest > MAX_AGE_MS) return { ok: false, reason: 'stale' };

  return { ok: true, mode: 'live', stations, updatedAt: new Date(newest).toISOString() };
}

module.exports = { RESOURCE_ID, MAX_AGE_MS, STALE_TEXT, buildUrl, parseIst, toStation, fetchLive };
