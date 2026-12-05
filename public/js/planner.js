/*
 * SmogShift planner. Pure functions, no DOM, no network.
 * Code decides the plan and every number in the receipt. The AI layer only explains them.
 * Loaded by the browser as a global and by Node tests through module.exports.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SmogPlanner = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DIRTY_FUELS = ['wood', 'coal', 'kerosene', 'dung'];

  function sum(list, f) {
    return list.reduce((acc, x) => acc + f(x), 0);
  }

  function round1(n) {
    return Math.round(n * 10) / 10;
  }

  // Input shape (see README): { activities, errands, home, permissions, members }
  // activities: [{ id, name, kind: 'fixed'|'flexible', outdoor: bool, minutes, isTrip, mode, km }]
  // errands:    [{ id, name, km, mode: 'car', canShare, altPossible }]
  // home:       { rooms, cookingFuel, purifier }
  // permissions:{ moveIndoors: bool }   (per-errand ticks live on each errand)
  function baseline(input) {
    const acts = input.activities || [];
    const errands = input.errands || [];
    const carActs = acts.filter((a) => a.isTrip && a.mode === 'car');
    const carErrands = errands.filter((e) => e.mode === 'car');
    return {
      carTrips: carActs.length + carErrands.length,
      kmDriven: round1(sum(carActs, (a) => a.km || 0) + sum(carErrands, (e) => e.km || 0)),
      outdoorMinutes: sum(acts.filter((a) => a.outdoor), (a) => a.minutes || 0),
    };
  }

  function tipApplies(tip, home) {
    if (tip.when === 'always') return true;
    if (tip.when === 'purifier') return !!(home && home.purifier);
    if (tip.when === 'dirtyFuel') return !!(home && DIRTY_FUELS.includes(home.cookingFuel));
    return false;
  }

  // Builds every candidate change from the input. Each change carries its own deltas,
  // so a change can be removed without touching any other.
  function candidates(input, tips) {
    const acts = input.activities || [];
    const errands = input.errands || [];
    const out = [];

    // 1. Flexible outdoor activities move indoors, only if the family allows it.
    if (input.permissions && input.permissions.moveIndoors) {
      acts
        .filter((a) => a.kind === 'flexible' && a.outdoor && (a.minutes || 0) > 0)
        .forEach((a) =>
          out.push({
            id: 'move-indoor-' + a.id,
            group: 'indoor-move',
            title: `Move "${a.name}" indoors`,
            detail: `${a.minutes} outdoor minutes become indoor minutes. Do it at home with windows shut.`,
            delta: { carTrips: 0, kmDriven: 0, outdoorMinutes: -a.minutes },
          }),
        );
    }

    // 2. Car errands the user ticked as "can share a trip" become one trip.
    const shareable = errands.filter((e) => e.mode === 'car' && e.canShare);
    const mergedIds = new Set();
    if (shareable.length >= 2) {
      const longest = Math.max(...shareable.map((e) => e.km || 0));
      const total = sum(shareable, (e) => e.km || 0);
      shareable.forEach((e) => mergedIds.add(e.id));
      out.push({
        id: 'share-trip',
        group: 'share-trip',
        title: `Combine ${shareable.map((e) => e.name).join(' and ')} into one trip`,
        detail: `${shareable.length} car trips become 1. Assumed route = the longer errand distance.`,
        delta: {
          carTrips: -(shareable.length - 1),
          kmDriven: round1(longest - total),
          outdoorMinutes: 0,
        },
      });
    }

    // 3. Short car errands the user marked as possible by metro, bus, walk or cycle.
    errands
      .filter((e) => e.mode === 'car' && e.altPossible && !mergedIds.has(e.id) && (e.km || 0) <= 5)
      .forEach((e) => {
        out.push({
          id: 'alt-mode-' + e.id,
          group: 'alt-mode',
          title: `Take a metro, bus, walk or cycle for "${e.name}"`,
          detail: `Replaces a ${e.km} km car trip. Pick whichever mode the family marked possible.`,
          delta: { carTrips: -1, kmDriven: -(e.km || 0), outdoorMinutes: 0 },
        });
      });

    // 4. Indoor air hacks and sustainable alternatives. They change no receipt numbers.
    (tips || [])
      .filter((t) => tipApplies(t, input.home))
      .forEach((t) =>
        out.push({
          id: 'tip-' + t.id,
          group: t.kind === 'sustainable' ? 'sustainable' : 'indoor-hack',
          title: t.text,
          detail: t.reason,
          source: t.source,
          sourceUrl: t.sourceUrl,
          delta: { carTrips: 0, kmDriven: 0, outdoorMinutes: 0 },
        }),
      );

    return out;
  }

  // accepted: { [changeId]: boolean }. A change with no entry is accepted by default.
  function computePlan(input, tips, accepted) {
    const acc = accepted || {};
    const before = baseline(input);
    const all = candidates(input, tips);
    const changes = all.map((c) => ({ ...c, accepted: acc[c.id] !== false }));
    const applied = changes.filter((c) => c.accepted);

    const delta = {
      carTrips: sum(applied, (c) => c.delta.carTrips),
      kmDriven: round1(sum(applied, (c) => c.delta.kmDriven)),
      outdoorMinutes: sum(applied, (c) => c.delta.outdoorMinutes),
    };
    const after = {
      carTrips: before.carTrips + delta.carTrips,
      kmDriven: round1(before.kmDriven + delta.kmDriven),
      outdoorMinutes: before.outdoorMinutes + delta.outdoorMinutes,
    };

    const fixed = (input.activities || []).filter((a) => a.kind === 'fixed');
    return {
      changes,
      fixed: fixed.map((a) => ({ id: a.id, name: a.name })),
      receipt: {
        before,
        after,
        delta,
        assumptions: [
          'Car trips: each car errand and each car school or work trip counts as one trip.',
          'Km driven: from the distances you entered. A shared trip is assumed to use the longer errand distance.',
          'Outdoor minutes: only the minutes you entered as outdoor. Nothing here measures air or exposure.',
          'These numbers describe your routine. They are not a measure of PM2.5, emissions or health.',
        ],
      },
    };
  }

  // Sample Delhi family used by the "Demo input" button and by the tests.
  function demoInput() {
    return {
      members: [{ id: 'f1', role: 'kid' }, { id: 'f2', role: 'adult' }, { id: 'f3', role: 'elder' }],
      activities: [
        { id: 'a1', name: 'School drop', kind: 'fixed', time: '08:00', outdoor: false, minutes: 0, isTrip: true, mode: 'car', km: 2.5 },
        { id: 'a2', name: 'Evening park walk', kind: 'flexible', time: '18:30', outdoor: true, minutes: 30, isTrip: false, mode: 'walk', km: 0 },
      ],
      errands: [
        { id: 'e1', name: 'Pharmacy run', km: 4, mode: 'car', canShare: true, altPossible: false },
        { id: 'e2', name: 'Sabzi mandi run', km: 3, mode: 'car', canShare: true, altPossible: false },
      ],
      home: { rooms: 3, cookingFuel: 'lpg', purifier: false },
      permissions: { moveIndoors: true },
    };
  }

  return { baseline, candidates, computePlan, tipApplies, demoInput, DIRTY_FUELS };
});
