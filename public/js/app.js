/* SmogShift front end. Plain JS. The receipt is computed here with the shared planner, so it updates instantly.
 * Gemini explanations and follow-up answers come from the server, which checks every reply. */
(function () {
  'use strict';

  const P = window.SmogPlanner;
  const $ = (sel, root = document) => root.querySelector(sel);
  const screens = { area: $('#screen-area'), routine: $('#screen-routine'), plan: $('#screen-plan') };

  const ROLES = ['kid', 'adult', 'elder', 'sensitive'];
  const FUELS = [
    ['lpg', 'LPG'], ['induction', 'Induction'], ['wood', 'Wood'], ['coal', 'Coal'], ['kerosene', 'Kerosene'], ['dung', 'Dung cake'],
  ];

  const state = {
    areas: [],
    area: 'rohini',
    live: false,
    readings: null,
    tips: [],
    config: { liveAvailable: false, geminiAvailable: false },
    qa: null,
    input: blankInput(),
    accepted: {},
    explain: null,
    explainTimer: null,
    qa: null,
    nextId: 1,
  };

  function blankInput() {
    return {
      members: [],
      activities: [],
      errands: [],
      home: { rooms: 3, cookingFuel: 'lpg', purifier: false },
      permissions: { moveIndoors: false },
    };
  }

  function demoInput() {
    return P.demoInput();
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function newId(prefix) {
    return prefix + Date.now().toString(36) + (state.nextId++);
  }
  function fmt(n) {
    return Number(n).toLocaleString('en-IN');
  }
  function signed(n) {
    return (n > 0 ? '+' : '') + fmt(n);
  }

  async function api(path, opts) {
    const res = await fetch(path, opts);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  // ---------- Visual chrome: progress bar and the haze level ----------
  const PROGRESS = { area: 33, routine: 66, plan: 100 };
  function setChrome(name) {
    const bar = document.getElementById('progress-bar');
    if (bar) bar.style.width = PROGRESS[name] + '%';
    // The haze lifts as the family builds a plan. Purely visual.
    document.body.dataset.haze = name === 'area' ? '0' : name === 'routine' ? '1' : document.body.dataset.haze || '1';
  }
  function setHazeFromPlan(plan) {
    const applied = plan.changes.filter((c) => c.accepted).length;
    document.body.dataset.haze = String(Math.max(1, Math.min(4, applied)));
  }

  // Small inline icons only. Each is a 24px outline glyph.
  const ICON = {
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    house: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l9-7 9 7"/><path d="M5.5 10v9.5h13V10"/><path d="M10 19.5v-5h4v5"/></svg>',
    leaf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14z"/><path d="M5 19l7-7"/></svg>',
    route: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H14a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h5.5"/></svg>',
  };
  function iconFor(group) {
    if (group === 'indoor-hack' || group === 'indoor-move') return ICON.house;
    if (group === 'sustainable') return ICON.leaf;
    return ICON.route;
  }

  // ---------- Routing ----------
  function currentRoute() {
    const raw = location.hash.replace(/^#\/?/, '');
    const [name, query] = raw.split('?');
    return { name: ['area', 'routine', 'plan'].includes(name) ? name : 'area', query: new URLSearchParams(query || '') };
  }

  function show(name) {
    Object.entries(screens).forEach(([k, el]) => (el.hidden = k !== name));
    document.querySelectorAll('.steps a').forEach((a) => {
      if (a.dataset.step === name) a.setAttribute('aria-current', 'step');
      else a.removeAttribute('aria-current');
    });
  }

  async function route() {
    const r = currentRoute();
    if (r.query.get('demo') === '1' && r.name !== 'area' && !state.input.activities.length) {
      state.input = demoInput();
      state.accepted = {};
    }
    show(r.name);
    setChrome(r.name);
    if (r.name === 'area') await renderArea();
    if (r.name === 'routine') renderRoutine();
    if (r.name === 'plan') {
      // Entering the plan always re-explains, so routine edits are reflected in the text.
      state.explain = null;
      state.qa = null;
      renderPlan();
    }
    $('#main').focus({ preventScroll: true });
  }

  // ---------- Screen 1: Your area ----------
  async function loadReadings() {
    state.readings = await api(`/api/readings?area=${encodeURIComponent(state.area)}&live=${state.live ? 1 : 0}`);
  }

  async function renderArea() {
    if (!state.readings) await loadReadings();
    const r = state.readings;
    const stale = r.liveStatus;
    const nearest = r.nearest || [];
    const spread = r.spread;
    const areaOptions = r.areas
      .map((a) => `<option value="${esc(a.id)}" ${a.id === r.area.id ? 'selected' : ''}>${esc(a.name)}</option>`)
      .join('');

    screens.area.innerHTML = `
      <div class="hero">
      <p class="eyebrow">Step 1</p>
      <h1 id="h-area">Where is your family?</h1>
      <p class="lede">We show the nearest CPCB stations to your area, and how much the air differs across Delhi at 5 Dec 2026, 8:00 PM IST.</p>
      </div>
      <div style="height:22px"></div>

      <div class="card">
        <div class="grid two">
          <div>
            <label for="area-select">Your area</label>
            <select id="area-select">${areaOptions}</select>
          </div>
          <div>
            <span class="label-chip" id="data-label">${esc(r.label)}</span>
            <label class="switch" for="live-toggle">
              <input type="checkbox" id="live-toggle" role="switch" aria-describedby="live-help" ${state.live ? 'checked' : ''} ${state.config.liveAvailable ? '' : 'disabled'} />
              <span class="track" aria-hidden="true"></span>
              <span>Live mode <span class="small-print">(off by default)</span></span>
            </label>
            <p id="live-help" class="small-print">${state.config.liveAvailable
              ? 'Calls the same data.gov.in feed. Works only from Indian networks. Falls back to the replay.'
              : 'Live mode needs DATAGOV_API_KEY on the server. The replay is shown.'}</p>
          </div>
        </div>
        ${stale ? `<p class="label-chip stale" role="status">${esc(stale)} · showing the recorded replay (${esc(r.liveReason || 'error')})</p>` : ''}
        ${r.mode === 'live' ? `<p class="small-print" role="status">Live data · updated ${esc(r.updatedAt)}</p>` : ''}
      </div>

      <div class="card">
        <h2>Nearest stations</h2>
        <p class="small-print" style="margin-top:-4px">${esc(r.valueLabel)}</p>
        <div class="station-list">
          ${nearest.map((s) => stationCard(s, r.stations)).join('')}
        </div>
      </div>

      <div class="card spread-card">
        <h2>Across Delhi, 5 Dec 2026, 8:00 PM IST</h2>
        ${spread ? spreadStrip(r.stations) : ''}
        ${spread ? `<p class="spread" role="note">
          <span>Highest: <strong>${esc(spread.high.station)} ${esc(spread.high.avg)}</strong></span>
          <span>vs lowest: <strong>${esc(spread.low.station)} ${esc(spread.low.avg)}</strong></span>
          <span>difference <strong>${esc(spread.gap)}</strong></span>
        </p>` : ''}
      </div>

      <div class="actions">
        <span class="small-print">${esc(r.label)}</span>
        <a class="btn" href="#/routine">Next: your family routine →</a>
      </div>`;

    $('#area-select').addEventListener('change', async (e) => {
      state.area = e.target.value;
      await loadReadings();
      renderArea();
    });
    $('#live-toggle').addEventListener('change', async (e) => {
      state.live = e.target.checked;
      await loadReadings();
      renderArea();
    });
  }

  // Position of a value between the lowest and highest available reading tonight (0 to 100).
  function scalePos(value, all) {
    const ok = all.filter((s) => s.available).map((s) => s.avg);
    const lo = Math.min(...ok);
    const hi = Math.max(...ok);
    return hi === lo ? 50 : ((value - lo) / (hi - lo)) * 100;
  }

  function stationCard(s, all) {
    const na = !s.available;
    const pos = na ? 0 : scalePos(s.avg, all);
    return `<article class="station">
      <div class="name">${esc(s.station)}</div>
      <div class="meta">${esc(s.agency)} · ${esc(s.distanceKm)} km away</div>
      <div class="value ${na ? 'na' : ''}">${na ? 'Reading unavailable' : esc(s.display)}</div>
      ${na
        ? ''
        : `<div class="rank" style="--pos:${pos.toFixed(1)}%" role="img" aria-label="Ranked ${Math.round(pos)} percent of the way from lowest to highest at 5 Dec 2026, 8:00 PM IST"></div>
           <div class="rank-note">Lowest to highest at 5 Dec 2026, 8:00 PM IST · range ${esc(s.min)} to ${esc(s.max)}</div>`}
    </article>`;
  }

  // All stations on one line, lowest to highest. Tikri Kalan is a hollow dot: no reading.
  function spreadStrip(all) {
    const ok = all.filter((s) => s.available).sort((a, b) => a.avg - b.avg);
    const hollow = all.filter((s) => !s.available);
    const marked = new Set(['NSIT Dwarka', 'DTU']);
    const dots = ok
      .map((s) => {
        const pos = scalePos(s.avg, all).toFixed(2);
        const isMarked = marked.has(s.station);
        const label = isMarked
          ? `<span class="strip-label ${s.station === 'DTU' ? 'up edge-r' : 'edge-l'}" style="left:${pos}%">${esc(s.station)} ${esc(s.display)}</span>`
          : '';
        return `<span class="strip-dot ${isMarked ? 'marked' : ''}" style="left:${pos}%" title="${esc(s.station)}: ${esc(s.display)}"></span>${label}`;
      })
      .join('');
    const none = hollow
      .map((s) => `<span class="strip-dot hollow" style="left:100%" title="${esc(s.station)}: Reading unavailable"></span>`)
      .join('');
    return `<div class="strip" role="img" aria-label="All stations from lowest to highest on 5 Dec 2026, 8:00 PM IST">
      <div class="strip-line"></div>${dots}${none}
    </div>
    <div class="strip-scale"><span>Lowest</span><span>Highest</span></div>
    ${hollow.map((s) => `<p class="strip-note"><span class="hollow-key" aria-hidden="true"></span>${esc(s.station)}: Reading unavailable</p>`).join('')}`;
  }

  // ---------- Screen 2: Your family routine ----------
  function renderRoutine() {
    const s = state.input;
    const memberRows = s.members.map((m) => `
      <div class="item" data-member="${esc(m.id)}">
        <div class="row" style="grid-template-columns:1fr auto">
          <div>
            <label for="role-${esc(m.id)}">Member</label>
            <select id="role-${esc(m.id)}" data-f="role">
              ${ROLES.map((r) => `<option value="${r}" ${m.role === r ? 'selected' : ''}>${r[0].toUpperCase() + r.slice(1)}</option>`).join('')}
            </select>
          </div>
          <div style="align-self:end"><button class="btn small danger" data-act="rm-member" data-id="${esc(m.id)}">Remove</button></div>
        </div>
      </div>`).join('');

    const actRows = s.activities.map((a) => `
      <div class="item ${a.kind === 'fixed' ? 'fixed-item' : ''}" data-kind="activity" data-id="${esc(a.id)}">
        <div class="item-head">${a.kind === 'fixed'
          ? `<span class="tag-fixed">${ICON.lock}Fixed</span>`
          : '<span class="tag-change">Can change</span>'}<span class="small-print">${esc(a.time || 'No time set')}</span></div>
        <div class="row">
          <div><label for="an-${esc(a.id)}">Name</label><input type="text" id="an-${esc(a.id)}" data-f="name" value="${esc(a.name)}" /></div>
          <div><label for="ak-${esc(a.id)}">Type</label>
            <select id="ak-${esc(a.id)}" data-f="kind">
              <option value="fixed" ${a.kind === 'fixed' ? 'selected' : ''}>Fixed</option>
              <option value="flexible" ${a.kind === 'flexible' ? 'selected' : ''}>Flexible</option>
            </select></div>
          <div><label for="at-${esc(a.id)}">Time</label><input type="time" id="at-${esc(a.id)}" data-f="time" value="${esc(a.time || '')}" /></div>
          <div><label for="am-${esc(a.id)}">Outdoor minutes</label><input type="number" min="0" id="am-${esc(a.id)}" data-f="minutes" value="${esc(a.minutes || 0)}" /></div>
        </div>
        <div class="row sub">
          <label class="check"><input type="checkbox" data-f="outdoor" ${a.outdoor ? 'checked' : ''}/> Outdoors</label>
          <label class="check"><input type="checkbox" data-f="isTrip" ${a.isTrip ? 'checked' : ''}/> Car trip</label>
          <div><label for="ak2-${esc(a.id)}">Trip km</label><input type="number" min="0" step="0.1" id="ak2-${esc(a.id)}" data-f="km" value="${esc(a.km || 0)}" /></div>
          <button class="btn small danger" data-act="rm-activity" data-id="${esc(a.id)}">Remove</button>
        </div>
      </div>`).join('');

    const errRows = s.errands.map((e) => `
      <div class="item" data-kind="errand" data-id="${esc(e.id)}">
        <div class="row">
          <div><label for="en-${esc(e.id)}">Errand</label><input type="text" id="en-${esc(e.id)}" data-f="name" value="${esc(e.name)}" /></div>
          <div><label for="ek-${esc(e.id)}">Car distance (km)</label><input type="number" min="0" step="0.1" id="ek-${esc(e.id)}" data-f="km" value="${esc(e.km)}" /></div>
          <label class="check"><input type="checkbox" data-f="canShare" ${e.canShare ? 'checked' : ''}/> Can share a trip</label>
          <label class="check"><input type="checkbox" data-f="altPossible" ${e.altPossible ? 'checked' : ''}/> Metro, bus, walk or cycle possible</label>
        </div>
        <div style="margin-top:8px; text-align:right"><button class="btn small danger" data-act="rm-errand" data-id="${esc(e.id)}">Remove</button></div>
      </div>`).join('');

    const h = s.home;
    screens.routine.innerHTML = `
      <p class="eyebrow">Step 2</p>
      <h1 id="h-routine">Your family routine</h1>
      <p class="lede">Tell us the day as it runs. Fixed items stay fixed. Only flexible items and errands can change.</p>
      <div class="actions" style="margin:0 0 14px">
        <button class="btn ghost" data-act="demo">Demo input · sample Delhi family</button>
        <button class="btn ghost" data-act="blank">Start blank</button>
      </div>

      <div class="card">
        <h2>Family</h2>
        <p class="small-print">Tags only. No health details.</p>
        ${memberRows || '<p class="empty">No one added yet.</p>'}
        <button class="btn small" data-act="add-member">+ Add a person</button>
      </div>

      <div class="card">
        <h2>Activities</h2>
        <p class="small-print">Fixed = must stay. Flexible = can change. Outdoor minutes count time spent outside.</p>
        ${actRows || '<p class="empty">No activities yet.</p>'}
        <button class="btn small" data-act="add-activity">+ Add an activity</button>
      </div>

      <div class="card">
        <h2>Errands by car</h2>
        <p class="small-print">Tick "Can share a trip" if this errand can be combined with another. Tick "possible" if a metro, bus, walk or cycle can do it.</p>
        ${errRows || '<p class="empty">No errands yet.</p>'}
        <button class="btn small" data-act="add-errand">+ Add an errand</button>
      </div>

      <div class="card">
        <h2>Home</h2>
        <div class="grid two">
          <div><label for="rooms">Rooms</label><input type="number" min="1" id="rooms" data-home="rooms" value="${esc(h.rooms)}" /></div>
          <div><label for="fuel">Cooking fuel</label>
            <select id="fuel" data-home="cookingFuel">
              ${FUELS.map(([v, l]) => `<option value="${v}" ${h.cookingFuel === v ? 'selected' : ''}>${l}</option>`).join('')}
            </select></div>
        </div>
        <label class="check"><input type="checkbox" data-home="purifier" ${h.purifier ? 'checked' : ''}/> We have an air purifier</label>
      </div>

      <div class="card">
        <h2>Permissions</h2>
        <label class="check"><input type="checkbox" id="perm-indoor" ${s.permissions.moveIndoors ? 'checked' : ''}/> The family allows moving flexible outdoor items indoors</label>
        <p class="small-print">Share-a-trip and metro/bus/walk/cycle choices are ticked on each errand above.</p>
      </div>

      <div class="actions">
        <a class="btn ghost" href="#/area">← Back</a>
        <button class="btn" data-act="build">Build my SmogShift plan →</button>
      </div>`;
    bindRoutine();
  }

  function bindRoutine() {
    const root = screens.routine;
    root.querySelectorAll('[data-act]').forEach((b) => {
      b.addEventListener('click', () => routineAction(b.dataset.act, b.dataset.id));
    });
    // Field edits update state in place, so typing keeps focus. The receipt recalculates on the plan screen.
    root.querySelectorAll('[data-kind]').forEach((box) => {
      box.querySelectorAll('[data-f]').forEach((el) => el.addEventListener('input', () => fieldChanged(box, el)));
      box.querySelectorAll('[data-f]').forEach((el) => el.addEventListener('change', () => fieldChanged(box, el)));
    });
    root.querySelectorAll('[data-member]').forEach((box) => {
      box.querySelector('[data-f="role"]').addEventListener('change', (e) => {
        const m = state.input.members.find((x) => x.id === box.dataset.member);
        if (m) m.role = e.target.value;
      });
    });
    root.querySelectorAll('[data-home]').forEach((el) => {
      el.addEventListener('change', () => {
        const k = el.dataset.home;
        state.input.home[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
      });
    });
    $('#perm-indoor').addEventListener('change', (e) => (state.input.permissions.moveIndoors = e.target.checked));
  }

  function fieldChanged(box, el) {
    const id = box.dataset.id;
    const list = box.dataset.kind === 'activity' ? state.input.activities : state.input.errands;
    const item = list.find((x) => x.id === id);
    if (!item) return;
    const f = el.dataset.f;
    if (el.type === 'checkbox') item[f] = el.checked;
    else if (el.type === 'number') item[f] = Number(el.value) || 0;
    else item[f] = el.value;
    if (box.dataset.kind === 'activity' && f === 'isTrip') item.mode = el.checked ? 'car' : 'walk';
  }

  function routineAction(act, id) {
    const s = state.input;
    if (act === 'demo') {
      state.input = demoInput();
      state.accepted = {};
    } else if (act === 'blank') {
      state.input = blankInput();
      state.accepted = {};
    } else if (act === 'add-member') {
      s.members.push({ id: newId('m'), role: 'adult' });
    } else if (act === 'rm-member') {
      s.members = s.members.filter((m) => m.id !== id);
    } else if (act === 'add-activity') {
      s.activities.push({ id: newId('a'), name: 'New activity', kind: 'flexible', time: '18:00', outdoor: false, minutes: 0, isTrip: false, mode: 'walk', km: 0 });
    } else if (act === 'rm-activity') {
      s.activities = s.activities.filter((a) => a.id !== id);
    } else if (act === 'add-errand') {
      s.errands.push({ id: newId('e'), name: 'New errand', km: 2, mode: 'car', canShare: false, altPossible: false });
    } else if (act === 'rm-errand') {
      s.errands = s.errands.filter((e) => e.id !== id);
    } else if (act === 'build') {
      location.hash = '#/plan';
      return;
    }
    renderRoutine();
  }

  // ---------- Screen 3: Your SmogShift plan ----------
  function computed() {
    return P.computePlan(state.input, state.tips, state.accepted);
  }

  function bar(before, after, max) {
    const pct = max > 0 ? Math.min(100, Math.round((after / max) * 100)) : 0;
    return `<div class="bar" aria-hidden="true"><span style="width:${pct}%"></span></div>`;
  }

  function renderPlan() {
    if (!state.tips.length) {
      screens.plan.innerHTML = '<p class="eyebrow">Step 3</p><h1 id="h-plan">Your SmogShift plan</h1><p class="empty">Loading plan…</p>';
      return;
    }
    const plan = computed();
    setHazeFromPlan(plan);
    const r = plan.receipt;
    const readings = state.readings;
    const sectionOf = (g) => plan.changes.filter((c) => c.group === g);
    const sections = [
      ['Low-emission routine', sectionOf('share-trip').concat(sectionOf('alt-mode'), sectionOf('indoor-move'))],
      ['Indoor air hacks', sectionOf('indoor-hack')],
      ['Sustainable alternatives', sectionOf('sustainable')],
    ];

    // Routine changes: Accept / Reject. Tips: "Will do" / "Skip". Tips stay out of the numbers.
    const changeHtml = (c) => {
      const isTip = c.group === 'indoor-hack' || c.group === 'sustainable';
      const yes = c.accepted;
      const icon = `<span class="ico ${c.accepted ? 'good' : ''}">${iconFor(c.group)}</span>`;
      const controls = isTip
        ? `<div class="toggle" role="group" aria-label="${esc(c.title)}">
            <button class="seg" aria-pressed="${yes}" data-accept="${esc(c.id)}" data-val="1">Will do</button>
            <button class="seg" aria-pressed="${state.accepted[c.id] === false}" data-accept="${esc(c.id)}" data-val="0">Skip</button>
          </div>`
        : `<div class="toggle" role="group" aria-label="Accept or reject: ${esc(c.title)}">
            <button class="seg" aria-pressed="${yes}" data-accept="${esc(c.id)}" data-val="1">Accept</button>
            <button class="seg" aria-pressed="${!yes}" data-accept="${esc(c.id)}" data-val="0">Reject</button>
          </div>`;
      return `<div class="change ${yes || isTip ? '' : 'off'}" data-change="${esc(c.id)}">
        ${icon}
        <div>
          <div class="t">${esc(c.title)}</div>
          <div class="d">${esc(c.detail)}</div>
        </div>
        ${controls}
      </div>`;
    };

    const sectionsHtml = sections.map(([title, list]) => `
      <div class="card">
        <h2>${esc(title)}</h2>
        ${list.length ? `<div class="tip-list">${list.map(changeHtml).join('')}</div>` : '<p class="empty">Nothing to suggest here for this routine.</p>'}
      </div>`).join('');

    const tipSource = (state.tips[0] && state.tips[0].sourceUrl) || '';
    const tipSourceTitle = (state.tips[0] && state.tips[0].source) || '';
    const tipSourceCard = tipSource
      ? `<p class="small-print source-line">Source for the indoor and sustainable tips: <a href="${esc(tipSource)}" target="_blank" rel="noopener noreferrer">${esc(tipSourceTitle)}</a></p>`
      : '';
    const pickedTips = plan.tipsPicked || [];

    const maxCar = Math.max(r.before.carTrips, 1);
    const maxKm = Math.max(r.before.kmDriven, 1);
    const maxOut = Math.max(r.before.outdoorMinutes, 1);
    const deltaCls = (n) => (n === 0 ? 'delta zero' : 'delta');

    const hiLang = state.explain ? state.explain : null;

    screens.plan.innerHTML = `
      <div class="hero">
      <p class="eyebrow">Step 3</p>
      <h1 id="h-plan">Your SmogShift plan</h1>
      <p class="headline">${esc(r.lines.en[0])} · ${esc(r.lines.en[2])}</p>
      <p class="lede">Here is what this family can change about the rest of its day.</p>
      </div>

      <div class="card">
        <h2>Fixed, kept as is</h2>
        <p>${esc(plan.fixedLine.en)}</p>
        <p>${plan.fixed.length ? plan.fixed.map((f) => `<span class="pill fixed">${esc(f.name)}</span>`).join(' ') : ''}</p>
        ${readings ? `<p class="small-print"><span class="label-chip">${esc(readings.label)}</span><br/>Nearest to ${esc(readings.area.name)}: ${(readings.nearest || []).map((n) => `${esc(n.station)} ${esc(n.display)}`).join(' · ')}</p>` : ''}
      </div>

      ${sectionsHtml}
      ${tipSourceCard ? `<div class="card source-card">${tipSourceCard}</div>` : ''}

      <div class="card receipt" aria-live="polite">
        <div class="receipt-head">
          <h2>Impact receipt</h2>
          <span class="small-print">Before and after, from your own inputs</span>
        </div>
        <div class="compare">
          <div class="metric">
            <div class="k">Car trips</div>
            <div class="ba"><span class="before">${fmt(r.before.carTrips)}</span><span class="arrow" aria-hidden="true">→</span><span class="after count" data-from="${r.before.carTrips}" data-to="${r.after.carTrips}">${fmt(r.after.carTrips)}</span></div>
            <span class="${deltaCls(r.delta.carTrips)}">${esc(r.lines.en[0])}</span>
            ${bar(r.before.carTrips, r.after.carTrips, maxCar)}
          </div>
          <div class="metric">
            <div class="k">Km driven</div>
            <div class="ba"><span class="before">${fmt(r.before.kmDriven)}</span><span class="arrow" aria-hidden="true">→</span><span class="after count" data-from="${r.before.kmDriven}" data-to="${r.after.kmDriven}">${fmt(r.after.kmDriven)}</span></div>
            <span class="${deltaCls(r.delta.kmDriven)}">${esc(r.lines.en[1])}</span>
            ${bar(r.before.kmDriven, r.after.kmDriven, maxKm)}
          </div>
          <div class="metric">
            <div class="k">Outdoor minutes</div>
            <div class="ba"><span class="before">${fmt(r.before.outdoorMinutes)}</span><span class="arrow" aria-hidden="true">→</span><span class="after count" data-from="${r.before.outdoorMinutes}" data-to="${r.after.outdoorMinutes}">${fmt(r.after.outdoorMinutes)}</span></div>
            <span class="${deltaCls(r.delta.outdoorMinutes)}">${esc(r.lines.en[2])}</span>
            ${bar(r.before.outdoorMinutes, r.after.outdoorMinutes, maxOut)}
          </div>
        </div>
        <details>
          <summary>Assumptions</summary>
          <ul>${r.assumptions.en.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>
        </details>
      </div>

      <div class="card picked-tips">
        <h2>Tips the family picked</h2>
        <p class="small-print">Tips are not counted in the receipt numbers above.</p>
        ${pickedTips.length
          ? `<ul>${pickedTips.map((t) => `<li>${esc(t.title)}</li>`).join('')}</ul>`
          : '<p class="empty">No tips picked yet. Choose "Will do" on any tip above.</p>'}
      </div>

      <div class="card explain assistant" id="explain-box" aria-live="polite">
        <p class="eyebrow">Explained in English and Hindi</p>
        ${renderExplain(hiLang)}
      </div>

      <div class="card">
        <h2>Ask one follow-up</h2>
        <form id="qa-form" class="qa">
          <label for="qa-q" class="sr-only" style="position:absolute;left:-9999px">Your question</label>
          <input type="text" id="qa-q" maxlength="300" placeholder="e.g. Why does the trip count go down?" />
          <button class="btn" type="submit">Ask</button>
        </form>
        <div id="qa-out" class="small-print" role="status" style="margin-top:10px">${renderQa()}</div>
      </div>

      <div class="actions">
        <a class="btn ghost" href="#/routine">← Edit routine</a>
        <span class="small-print">Numbers describe the routine only. They do not measure air quality, exposure or health.</span>
      </div>`;

    screens.plan.querySelectorAll('[data-accept]').forEach((b) => {
      b.addEventListener('click', () => {
        state.accepted[b.dataset.accept] = b.dataset.val === '1';
        renderPlan();
        scheduleExplain();
      });
    });
    $('#qa-form').addEventListener('submit', askFollowUp);
    countUp();
    bindSampleGuard();
    if (!state.explain) scheduleExplain(0);
  }

  // Receipt numbers count up from the before value to the after value. Ends on the exact same text.
  function countUp() {
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    screens.plan.querySelectorAll('.count').forEach((el) => {
      const from = Number(el.dataset.from);
      const to = Number(el.dataset.to);
      const decimals = (String(to).split('.')[1] || '').length;
      const final = fmt(to);
      if (reduce || from === to) { el.textContent = final; return; }
      const start = performance.now();
      const dur = 900;
      const step = (now) => {
        const t = Math.min(1, (now - start) / dur);
        const eased = 1 - Math.pow(1 - t, 3);
        const v = from + (to - from) * eased;
        el.textContent = t >= 1 ? final : Number(v.toFixed(decimals)).toLocaleString('en-IN', { maximumFractionDigits: decimals });
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  function renderExplain(ex) {
    if (!ex) return '<p class="empty">Writing the explanation…</p>';
    const badge = ex.source === 'gemini'
      ? '<span class="badge">Explained by Gemini · numbers checked against the receipt</span>'
      : `<span class="badge">Template text${ex.note ? ' · ' + esc(ex.note) : ''}</span>`;
    return `${badge}
      <p style="margin-top:10px">${esc(ex.en).replace(/\n/g, '<br/>')}</p>
      <p class="hi" lang="hi">${esc(ex.hi).replace(/\n/g, '<br/>')}</p>
      ${renderGemPanel(ex.debug)}`;
  }

  // "What was sent to Gemini": collapsed by default. Shows only the prompt, the reply and the guard verdict.
  function renderGemPanel(debug) {
    if (!debug) return '';
    const prompt = debug.prompt ? esc(debug.prompt) : 'Gemini was not called for this request.';
    const raw = debug.rawReply ? esc(debug.rawReply) : 'No reply came back.';
    return `<details class="gem-panel">
      <summary>What was sent to Gemini</summary>
      <div class="gem-body">
        <p class="small-print">This is the request for the current routine only. It holds the routine you entered and the receipt numbers.</p>
        <h3>Prompt sent</h3>
        <pre class="gem-pre">${prompt}</pre>
        <h3>Reply received</h3>
        <pre class="gem-pre">${raw}</pre>
        <p class="gem-verdict"><strong>Guard:</strong> ${esc(debug.verdict)}</p>
        <div class="sample-box">
          <button type="button" class="btn ghost small" id="sample-guard-btn">See the guard on a sample bad reply</button>
          <div id="sample-guard-out" role="status" aria-live="polite"></div>
        </div>
      </div>
    </details>`;
  }

  // Runs the fixed sample through the real guard on the server. Shown only inside the panel.
  function bindSampleGuard() {
    const btn = document.getElementById('sample-guard-btn');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      const out = document.getElementById('sample-guard-out');
      out.textContent = 'Running the sample…';
      try {
        const s = await api('/api/sample-guard', jsonPost({ input: state.input, accepted: state.accepted }));
        out.innerHTML = `<p class="sample-tag">SAMPLE · not the real reply</p>
          <p class="sample-text">“${esc(s.sample.en)}”</p>
          <p class="gem-verdict"><strong>${esc(s.verdict)}</strong></p>`;
      } catch (e) {
        out.textContent = 'The sample could not run right now.';
      }
    });
  }

  function renderQa() {
    if (!state.qa) return '';
    return `<p>${esc(state.qa.en)}</p><p class="hi" lang="hi">${esc(state.qa.hi)}</p>
      <span class="badge">${state.qa.source === 'gemini' ? 'Answered by Gemini · checked' : 'Template text' + (state.qa.note ? ' · ' + esc(state.qa.note) : '')}</span>`;
  }

  function scheduleExplain(delay = 500) {
    clearTimeout(state.explainTimer);
    state.explainTimer = setTimeout(async () => {
      try {
        state.explain = await api('/api/explain', jsonPost({ input: state.input, accepted: state.accepted }));
      } catch (e) {
        state.explain = {
          source: 'template',
          en: 'The explanation service is offline. The receipt above is still correct for your inputs.',
          hi: 'व्याख्या सेवा अभी उपलब्ध नहीं है। ऊपर की रसीद आपके इनपुट के लिए सही है।',
          note: 'offline',
        };
      }
      const box = $('#explain-box');
      if (box) {
        box.innerHTML = `<p class="eyebrow">Explained in English and Hindi</p>${renderExplain(state.explain)}`;
        bindSampleGuard();
      }
    }, delay);
  }

  async function askFollowUp(e) {
    e.preventDefault();
    const q = $('#qa-q').value.trim();
    if (!q) return;
    $('#qa-out').textContent = 'Thinking…';
    try {
      state.qa = await api('/api/ask', jsonPost({ question: q, input: state.input, accepted: state.accepted }));
    } catch (err) {
      state.qa = { source: 'template', en: 'Could not answer right now. The receipt above still holds.', hi: 'अभी उत्तर नहीं दे पाए। ऊपर की रसीद वैसी ही है।', note: 'offline' };
    }
    $('#qa-out').innerHTML = renderQa();
  }

  function jsonPost(body) {
    return { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  }

  // ---------- Boot ----------
  async function boot() {
    const [cfg, tips, readings] = await Promise.all([
      api('/api/config'),
      api('/api/tips'),
      api(`/api/readings?area=${state.area}&live=0`),
    ]);
    state.config = cfg;
    state.tips = tips;
    state.readings = readings;
    state.areas = readings.areas;
    window.addEventListener('hashchange', route);
    if (!location.hash) location.hash = '#/area';
    route();
  }

  boot().catch((err) => {
    screens.area.hidden = false;
    screens.area.innerHTML = `<h1 id="h-area">SmogShift could not start</h1><p class="empty">${esc(err.message)}</p>`;
  });
})();
