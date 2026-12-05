'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const R = require('../lib/readings');

const EXPECTED = {
  DTU: ['28.7500499', '77.1112615', 423, 325, 500],
  Sirifort: ['28.5504249', '77.2159377', 391, 320, 436],
  'Burari Crossing': ['28.7256504', '77.2011573', 389, 302, 476],
  'North Campus DU': ['28.689924', '77.214261', 388, 312, 445],
  'Chandni Chowk': ['28.656756', '77.227234', 374, 279, 458],
  'Vivek Vihar': ['28.672342', '77.31526', 364, 311, 396],
  'Anand Vihar': ['28.647622', '77.315809', 335, 234, 373],
  'IIT Delhi': ['28.54246', '77.191651', 334, 270, 368],
  'IGI Airport T3': ['28.5627763', '77.1180053', 207, 85, 317],
  'NSIT Dwarka': ['28.60909', '77.0325413', 146, 105, 193],
};

test('every reading matches the CSV exactly', () => {
  const stations = R.loadReplay();
  assert.equal(stations.length, 11);
  for (const s of stations) {
    if (s.station === 'Tikri Kalan') continue;
    const [lat, lon, avg, min, max] = EXPECTED[s.station];
    assert.equal(s.avg, avg, s.station + ' avg');
    assert.equal(s.min, min, s.station + ' min');
    assert.equal(s.max, max, s.station + ' max');
    assert.equal(s.latitude, Number(lat));
    assert.equal(s.longitude, Number(lon));
  }
});

test('Tikri Kalan shows Reading unavailable, never a clean-air value', () => {
  const tikri = R.loadReplay().find((s) => s.station === 'Tikri Kalan');
  assert.equal(tikri.available, false);
  assert.equal(tikri.display, 'Reading unavailable');
  assert.equal(tikri.avg, null);
});

test('CSV file matches the brief: header plus 11 rows', () => {
  const text = fs.readFileSync(R.REPLAY_FILE, 'utf8').trim().split('\n');
  assert.equal(text[0], 'station,agency,latitude,longitude,avg,min,max');
  assert.equal(text.length, 12);
});

test('nearest stations are ranked by distance and there are three of them', () => {
  const stations = R.loadReplay();
  const area = R.findArea('dwarka');
  const near = R.nearestStations(stations, area.lat, area.lon, 3);
  assert.equal(near.length, 3);
  assert.equal(near[0].station, 'NSIT Dwarka');
  assert.ok(near[0].distanceKm <= near[1].distanceKm && near[1].distanceKm <= near[2].distanceKm);
});

test('city spread names the highest and lowest station tonight', () => {
  const spread = R.citySpread(R.loadReplay());
  assert.equal(spread.high.station, 'DTU');
  assert.equal(spread.high.avg, 423);
  assert.equal(spread.low.station, 'NSIT Dwarka');
  assert.equal(spread.low.avg, 146);
  assert.equal(spread.gap, 277);
  assert.deepEqual(spread.unavailable, ['Tikri Kalan']);
});

test('replay label is shown exactly as briefed', () => {
  const payload = R.readingsPayload(R.loadReplay(), 'rohini');
  assert.equal(payload.label, 'Recorded replay · CPCB feed · 5 Dec 2026, 8:00 PM IST');
  assert.equal(payload.valueLabel, 'CPCB PM2.5 index (as published)');
});

test('no unit appears in any data or UI text', () => {
  const roots = [path.join(__dirname, '..', 'data'), path.join(__dirname, '..', 'public'), path.join(__dirname, '..', 'lib')];
  const banned = /µg|μg|ug\/m|m³|mg\/m/i;
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
      const p = path.join(dir, d.name);
      return d.isDirectory() ? walk(p) : [p];
    });
  for (const root of roots) {
    for (const file of walk(root)) {
      if (/\.(csv|json|js|html|css)$/.test(file)) {
        assert.ok(!banned.test(fs.readFileSync(file, 'utf8')), 'unit found in ' + file);
      }
    }
  }
});
