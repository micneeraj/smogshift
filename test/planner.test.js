'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../public/js/planner.js');
const { TIPS } = require('../server');

const demo = () => P.demoInput();
const find = (plan, prefix) => plan.changes.find((c) => c.id.startsWith(prefix));

test('demo family: school drop stays fixed, walk moves indoors, two errands become one trip', () => {
  const plan = P.computePlan(demo(), TIPS, {});
  assert.deepEqual(plan.fixed.map((f) => f.name), ['School drop']);
  assert.ok(find(plan, 'move-indoor-a2'), 'indoor move present');
  assert.ok(find(plan, 'share-trip'), 'share-trip present');
});

test('demo family receipt: 30 fewer outdoor minutes and 1 fewer car trip', () => {
  const { receipt } = P.computePlan(demo(), TIPS, {});
  assert.equal(receipt.delta.outdoorMinutes, -30);
  assert.equal(receipt.delta.carTrips, -1);
  assert.deepEqual(receipt.before, { carTrips: 3, kmDriven: 9.5, outdoorMinutes: 30 });
  assert.deepEqual(receipt.after, { carTrips: 2, kmDriven: 6.5, outdoorMinutes: 0 });
  assert.equal(receipt.delta.kmDriven, -3);
});

test('turning off the indoor permission removes only the indoor change', () => {
  const input = demo();
  input.permissions.moveIndoors = false;
  const plan = P.computePlan(input, TIPS, {});
  assert.equal(find(plan, 'move-indoor'), undefined);
  assert.ok(find(plan, 'share-trip'), 'share-trip still there');
  assert.equal(plan.receipt.delta.outdoorMinutes, 0);
  assert.equal(plan.receipt.delta.carTrips, -1);
});

test('turning off canShare on both errands removes only the share change', () => {
  const input = demo();
  input.errands.forEach((e) => (e.canShare = false));
  const plan = P.computePlan(input, TIPS, {});
  assert.equal(find(plan, 'share-trip'), undefined);
  assert.ok(find(plan, 'move-indoor-a2'), 'indoor move still there');
  assert.equal(plan.receipt.delta.carTrips, 0);
  assert.equal(plan.receipt.delta.outdoorMinutes, -30);
});

test('both permissions off: both deltas are 0', () => {
  const input = demo();
  input.permissions.moveIndoors = false;
  input.errands.forEach((e) => (e.canShare = false));
  const { receipt } = P.computePlan(input, TIPS, {});
  assert.equal(receipt.delta.carTrips, 0);
  assert.equal(receipt.delta.outdoorMinutes, 0);
  assert.equal(receipt.delta.kmDriven, 0);
});

test('rejecting a change removes its delta from the receipt; accepting restores it', () => {
  const rejected = P.computePlan(demo(), TIPS, { 'move-indoor-a2': false });
  assert.equal(rejected.receipt.delta.outdoorMinutes, 0);
  assert.equal(rejected.receipt.delta.carTrips, -1);
  const accepted = P.computePlan(demo(), TIPS, { 'move-indoor-a2': true });
  assert.equal(accepted.receipt.delta.outdoorMinutes, -30);
});

test('editing the routine recalculates the receipt', () => {
  const input = demo();
  input.activities.find((a) => a.id === 'a2').minutes = 45;
  const { receipt } = P.computePlan(input, TIPS, {});
  assert.equal(receipt.delta.outdoorMinutes, -45);
  assert.equal(receipt.before.outdoorMinutes, 45);

  input.errands.push({ id: 'e3', name: 'Bank', km: 2, mode: 'car', canShare: true, altPossible: false });
  const next = P.computePlan(input, TIPS, {});
  assert.equal(next.receipt.before.carTrips, 4);
  assert.equal(next.receipt.delta.carTrips, -2, 'three shareable errands become one trip');
});

test('alt-mode suggestion replaces a short car errand and is not double-counted with a merge', () => {
  const input = demo();
  input.errands[0].altPossible = true; // pharmacy, 4 km, still shareable
  const plan = P.computePlan(input, TIPS, {});
  assert.equal(find(plan, 'alt-mode-e1'), undefined, 'merged errand is not also an alt-mode change');
  input.errands[0].canShare = false;
  input.errands[1].canShare = false;
  const solo = P.computePlan(input, TIPS, {});
  assert.ok(find(solo, 'alt-mode-e1'));
  assert.equal(solo.receipt.delta.carTrips, -1);
});

test('purifier and dirty fuel tips appear only when they apply', () => {
  const input = demo();
  let plan = P.computePlan(input, TIPS, {});
  assert.equal(find(plan, 'tip-purifier-maintenance'), undefined);
  assert.equal(find(plan, 'tip-cleaner-cooking'), undefined);
  input.home = { rooms: 2, cookingFuel: 'wood', purifier: true };
  plan = P.computePlan(input, TIPS, {});
  assert.ok(find(plan, 'tip-purifier-maintenance'));
  assert.ok(find(plan, 'tip-cleaner-cooking'));
});

test('tips and sustainable items change no receipt numbers', () => {
  const plan = P.computePlan(demo(), TIPS, {});
  plan.changes
    .filter((c) => c.group === 'indoor-hack' || c.group === 'sustainable')
    .forEach((c) => assert.deepEqual(c.delta, { carTrips: 0, kmDriven: 0, outdoorMinutes: 0 }));
});

test('every tip cites the NCDC advisory, never "source pending"', () => {
  const NCDC = 'https://ncdc.mohfw.gov.in/wp-content/uploads/2024/05/1-ADVISORY-ON-AIR-POLLUTION-AND-HEALTH.pdf';
  assert.equal(TIPS.length, 7);
  TIPS.forEach((t) => {
    assert.match(t.source, /Advisory on Air Pollution and Health/, t.id);
    assert.equal(t.sourceUrl, NCDC, t.id);
    assert.ok(!/source pending/i.test(JSON.stringify(t)), t.id);
  });
});

test('plan changes carry the source URL for tips', () => {
  const plan = P.computePlan(demo(), TIPS, {});
  const tip = plan.changes.find((c) => c.id === 'tip-windows-shut');
  assert.equal(tip.sourceUrl, TIPS.find((t) => t.id === 'windows-shut').sourceUrl);
});

test('receipt carries assumptions and no PM2.5, exposure or health claim', () => {
  const { receipt } = P.computePlan(demo(), TIPS, {});
  const text = receipt.assumptions.en.join(' ').toLowerCase();
  assert.ok(text.includes('not a measure of pm2.5'));
  assert.ok(!/reduc\w* (your )?exposure|improv\w* (your )?health|cleaner air|lowers pm/.test(text));
});
