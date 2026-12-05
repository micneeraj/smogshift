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
  const TIP_GROUPS = ['indoor-hack', 'sustainable'];

  function sum(list, f) {
    return list.reduce((acc, x) => acc + f(x), 0);
  }
  function round1(n) {
    return Math.round(n * 10) / 10;
  }
  // Ends a sentence with a full stop only when it does not already end with punctuation.
  function endS(s, mark = '.') {
    const t = String(s).trim();
    return /[.!?।]$/.test(t) ? t : t + mark;
  }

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

  // Each candidate carries its own deltas, so removing one never touches another.
  function candidates(input, tips) {
    const acts = input.activities || [];
    const errands = input.errands || [];
    const out = [];

    if (input.permissions && input.permissions.moveIndoors) {
      acts
        .filter((a) => a.kind === 'flexible' && a.outdoor && (a.minutes || 0) > 0)
        .forEach((a) =>
          out.push({
            id: 'move-indoor-' + a.id,
            group: 'indoor-move',
            title: `Move "${a.name}" indoors`,
            titleHi: `"${a.name}" को घर के अंदर करें`,
            detail: endS(`${a.minutes} outdoor minutes become indoor minutes. Do it at home with windows shut`),
            detailHi: endS(`${a.minutes} बाहर के मिनट घर के अंदर के मिनट बन जाते हैं। खिड़कियाँ बंद रखकर घर पर करें`),
            delta: { carTrips: 0, kmDriven: 0, outdoorMinutes: -a.minutes },
          }),
        );
    }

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
        titleHi: `${shareable.map((e) => e.name).join(' और ')} को एक यात्रा में मिलाएँ`,
        detail: endS(`${shareable.length} car trips become 1. Assumed route is the longer errand distance`),
        detailHi: endS(`${shareable.length} कार यात्राएँ 1 बन जाएँगी। मान्यता: मार्ग लंबी वाली दूरी के बराबर है`),
        delta: { carTrips: -(shareable.length - 1), kmDriven: round1(longest - total), outdoorMinutes: 0 },
      });
    }

    errands
      .filter((e) => e.mode === 'car' && e.altPossible && !mergedIds.has(e.id) && (e.km || 0) <= 5)
      .forEach((e) =>
        out.push({
          id: 'alt-mode-' + e.id,
          group: 'alt-mode',
          title: `Take a metro, bus, walk or cycle for "${e.name}"`,
          titleHi: `"${e.name}" के लिए मेट्रो, बस, पैदल या साइकिल लें`,
          detail: endS(`Replaces a ${e.km} km car trip. Pick whichever mode the family marked possible`),
          detailHi: endS(`${e.km} km की कार यात्रा की जगह। परिवार जो साधन संभव मानता है, वह चुनें`),
          delta: { carTrips: -1, kmDriven: -(e.km || 0), outdoorMinutes: 0 },
        }),
      );

    (tips || [])
      .filter((t) => tipApplies(t, input.home))
      .forEach((t) =>
        out.push({
          id: 'tip-' + t.id,
          group: t.kind === 'sustainable' ? 'sustainable' : 'indoor-hack',
          title: t.text,
          titleHi: t.text_hi,
          detail: t.reason,
          detailHi: t.reason_hi,
          source: t.source,
          sourceUrl: t.sourceUrl,
          delta: { carTrips: 0, kmDriven: 0, outdoorMinutes: 0 },
        }),
      );

    return out;
  }

  // Plain-words receipt lines, in English and Hindi. Numbers stay as numerals.
  function receiptLines(delta) {
    const en = [];
    const hi = [];
    const c = delta.carTrips;
    if (c === 0) {
      en.push('No change in car trips');
      hi.push('कार यात्राओं में कोई बदलाव नहीं');
    } else if (c < 0) {
      en.push(`${-c} fewer car ${-c === 1 ? 'trip' : 'trips'}`);
      hi.push(`${-c} कार ${-c === 1 ? 'यात्रा' : 'यात्राएँ'} कम`);
    } else {
      en.push(`${c} more car ${c === 1 ? 'trip' : 'trips'}`);
      hi.push(`${c} कार ${c === 1 ? 'यात्रा' : 'यात्राएँ'} ज़्यादा`);
    }
    const k = delta.kmDriven;
    if (k === 0) {
      en.push('no change in km driven');
      hi.push('ड्राइविंग (km) में कोई बदलाव नहीं');
    } else if (k < 0) {
      en.push(`${-k} km less driving`);
      hi.push(`${-k} km कम ड्राइविंग`);
    } else {
      en.push(`${k} km more driving`);
      hi.push(`${k} km ज़्यादा ड्राइविंग`);
    }
    const o = delta.outdoorMinutes;
    if (o === 0) {
      en.push('no change in outdoor minutes');
      hi.push('बाहर के मिनटों में कोई बदलाव नहीं');
    } else if (o < 0) {
      en.push(`${-o} fewer outdoor minutes`);
      hi.push(`${-o} बाहर के मिनट कम`);
    } else {
      en.push(`${o} more outdoor minutes`);
      hi.push(`${o} बाहर के मिनट ज़्यादा`);
    }
    return { en, hi };
  }

  function fixedLine(fixed) {
    if (!fixed.length) {
      return { en: 'No fixed items in this routine.', hi: 'इस दिनचर्या में कोई तय गतिविधि नहीं है।' };
    }
    const names = fixed.map((f) => f.name).join(', ');
    return {
      en: `Fixed items stay as they are: ${names}.`,
      hi: `ये तय गतिविधियाँ जैसी हैं वैसी रहेंगी: ${names}।`,
    };
  }

  const ASSUMPTIONS = {
    en: [
      'Car trips: each car errand and each car school or work trip counts as one trip.',
      'Km driven: from the distances you entered. A shared trip is assumed to use the longer errand distance.',
      'Outdoor minutes: only the minutes you entered as outdoor. Nothing here measures air or exposure.',
      'These numbers describe your routine. They are not a measure of PM2.5, emissions or health.',
    ],
    hi: [
      'कार यात्राएँ: हर कार वाला काम और हर कार वाली स्कूल या काम की यात्रा एक यात्रा गिनी जाती है।',
      'कुल किलोमीटर: आपके डाले गए किलोमीटर से। साथ की यात्रा में लंबी वाली दूरी मानी जाती है।',
      'बाहर के मिनट: केवल वे मिनट जो आपने बाहर के बताए। यहाँ हवा या संपर्क नहीं मापा जाता।',
      'ये संख्याएँ केवल आपकी दिनचर्या दिखाती हैं। ये PM2.5, उत्सर्जन या स्वास्थ्य का माप नहीं हैं।',
    ],
  };

  // accepted: { [changeId]: boolean }.
  // Routine changes are accepted unless rejected. Tips are not picked unless the family says "Will do".
  function computePlan(input, tips, accepted) {
    const acc = accepted || {};
    const before = baseline(input);
    const all = candidates(input, tips);
    const changes = all.map((c) => {
      const isTip = TIP_GROUPS.includes(c.group);
      const yes = isTip ? acc[c.id] === true : acc[c.id] !== false;
      return { ...c, accepted: yes };
    });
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

    const fixed = (input.activities || []).filter((a) => a.kind === 'fixed').map((a) => ({ id: a.id, name: a.name }));
    return {
      changes,
      fixed,
      fixedLine: fixedLine(fixed),
      tipsPicked: changes
        .filter((c) => c.accepted && TIP_GROUPS.includes(c.group))
        .map((c) => ({ id: c.id, title: c.title, titleHi: c.titleHi })),
      receipt: {
        before,
        after,
        delta,
        lines: receiptLines(delta),
        assumptions: ASSUMPTIONS,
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

  return { baseline, candidates, computePlan, tipApplies, demoInput, receiptLines, fixedLine, endS, DIRTY_FUELS, ASSUMPTIONS };
});
