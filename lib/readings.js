'use strict';
// Reads the recorded CPCB replay and picks the nearest stations.
// Values are passed through exactly as published. No unit is added anywhere.

const fs = require('fs');
const path = require('path');

const REPLAY_FILE = path.join(__dirname, '..', 'data', 'replay_2026-12-05_2000.csv');
const REPLAY_LABEL = 'Recorded replay · CPCB feed · 5 Dec 2026, 8:00 PM IST';
const VALUE_LABEL = 'CPCB PM2.5 index (as published)';
const UNAVAILABLE = 'Reading unavailable';

// Approximate centres of areas families choose from. Only used to rank stations by distance.
const AREAS = [
  { id: 'rohini', name: 'Rohini', lat: 28.7041, lon: 77.1025 },
  { id: 'dwarka', name: 'Dwarka', lat: 28.5921, lon: 77.046 },
  { id: 'old-delhi', name: 'Old Delhi / Chandni Chowk', lat: 28.6562, lon: 77.2310 },
  { id: 'laxmi-nagar', name: 'Laxmi Nagar', lat: 28.6358, lon: 77.277 },
  { id: 'lajpat-nagar', name: 'Lajpat Nagar', lat: 28.5677, lon: 77.2433 },
  { id: 'burari', name: 'Burari', lat: 28.7480, lon: 77.2030 },
  { id: 'anand-vihar', name: 'Anand Vihar', lat: 28.6469, lon: 77.3163 },
  { id: 'hauz-khas', name: 'Hauz Khas', lat: 28.5494, lon: 77.2001 },
];

function parseCsv(text) {
  const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim() !== '');
  const header = lines.shift().split(',');
  return lines.map((line) => {
    const cells = line.split(',');
    const row = {};
    header.forEach((h, i) => (row[h] = cells[i]));
    const num = (v) => (v === 'NA' || v === undefined || v === '' ? null : Number(v));
    const avg = num(row.avg);
    return {
      station: row.station,
      agency: row.agency,
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      avg,
      min: num(row.min),
      max: num(row.max),
      available: avg !== null,
      // Display text. Tikri Kalan shows the unavailable notice, never a clean-air value.
      display: avg === null ? UNAVAILABLE : String(avg),
    };
  });
}

function loadReplay(file = REPLAY_FILE) {
  return parseCsv(fs.readFileSync(file, 'utf8'));
}

function distanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// Nearest `count` stations to a point, nearest first. Unavailable stations are kept but flagged.
function nearestStations(stations, lat, lon, count = 3) {
  return stations
    .map((s) => ({ ...s, distanceKm: distanceKm(lat, lon, s.latitude, s.longitude) }))
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, count)
    .map((s) => ({ ...s, distanceKm: Math.round(s.distanceKm * 10) / 10 }));
}

// Spread across the city tonight, using available stations only.
function citySpread(stations) {
  const ok = stations.filter((s) => s.available);
  const sorted = [...ok].sort((a, b) => b.avg - a.avg);
  const high = sorted[0];
  const low = sorted[sorted.length - 1];
  return {
    high: { station: high.station, avg: high.avg },
    low: { station: low.station, avg: low.avg },
    gap: high.avg - low.avg,
    unavailable: stations.filter((s) => !s.available).map((s) => s.station),
  };
}

function findArea(id) {
  return AREAS.find((a) => a.id === id) || AREAS[0];
}

function readingsPayload(stationsList, areaId) {
  const area = findArea(areaId);
  return {
    label: REPLAY_LABEL,
    valueLabel: VALUE_LABEL,
    mode: 'replay',
    area: { id: area.id, name: area.name },
    areas: AREAS.map((a) => ({ id: a.id, name: a.name })),
    nearest: nearestStations(stationsList, area.lat, area.lon, 3).map(toPublic),
    spread: citySpread(stationsList),
    stations: stationsList.map(toPublic),
  };
}

function toPublic(s) {
  const out = {
    station: s.station,
    agency: s.agency,
    avg: s.avg,
    min: s.min,
    max: s.max,
    available: s.available,
    display: s.display,
  };
  if (s.distanceKm !== undefined) out.distanceKm = s.distanceKm;
  return out;
}

module.exports = {
  REPLAY_FILE,
  REPLAY_LABEL,
  VALUE_LABEL,
  UNAVAILABLE,
  AREAS,
  parseCsv,
  loadReplay,
  distanceKm,
  nearestStations,
  citySpread,
  readingsPayload,
  findArea,
};
