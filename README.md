# SmogShift

**School drop is fixed. What can this family change about the rest of its day?**

SmogShift is a working prototype for the Hack2Skill PromptWars Virtual Challenge 06, *Urban Air Quality Assistant*. It helps a family get through winter smog with a low-emission daily routine, indoor air hacks and sustainable alternatives. Each accepted change comes with an impact receipt that shows before, after and the difference in car trips, km driven and outdoor minutes, recalculated from the family's own inputs.

## What it does

1. **Your area.** Pick an area. See the three nearest CPCB stations, the replay label, and how far the index differs across Delhi tonight (e.g. NSIT Dwarka 146 vs DTU 423).
2. **Your family routine.** Add people as simple tags (kid, adult, elder, sensitive, with no health details), fixed and flexible activities with times and outdoor minutes, car errands with distance in km, and home details. *Demo input* loads a sample Delhi family.
3. **Your SmogShift plan.**
   - *Low-emission routine*: fixed items stay fixed. Flexible outdoor items move indoors only if the family allows it. Car errands marked "can share a trip" become one trip. Short errands marked "metro, bus, walk or cycle possible" are suggested for those modes.
   - *Indoor air hacks*: a vetted list in `data/indoor_tips.json`, each with a reason and a source field.
   - *Sustainable alternatives*: avoiding waste burning, and a cleaner cooking option where the fuel allows.
   - *Impact receipt*: before, after and difference, with assumptions shown. It does **not** claim any change in PM2.5, personal exposure, emissions or health.
   - Accept or reject each change. The receipt updates instantly.

## Real data, and its limits

- **Source:** the CPCB "Real time Air Quality Index from various locations" feed on data.gov.in (resource `3b01bcb8-0b14-4abf-b6f2-c1bfd384ba69`), pollutant PM2.5, last update 05-12-2026 20:00:00 IST.
- **Replay file:** `data/replay_2026-12-05_2000.csv`. These 11 rows are the only readings the app shows by default. Values are shown exactly as published, as "CPCB PM2.5 index (as published)". No unit is shown anywhere because the unit is not confirmed.
- **Tikri Kalan** shows "Reading unavailable". It is never shown as clean air.
- **Live mode needs an Indian network; the hosted demo runs on the recorded 5 Dec 2026, 8 PM IST CPCB replay.**
- **Live mode** is off by default. When on, the server calls the same data.gov.in resource using `DATAGOV_API_KEY`. If the call fails or the data is more than 2 hours old, the app shows "Live data unavailable / stale" and falls back to the replay.
- **Limits:**
  - The data.gov.in API only answers from Indian networks. Live mode will fail from outside India and fall back to the replay.
  - The replay is a single recorded snapshot, not a live feed.
  - Area coordinates are approximate centres, used only to rank the nearest stations.
  - Indoor tips are the seven points from the MoHFW / NCDC advisory "Advisory on Air Pollution and Health" (see `data/indoor_tips.json`). They are general guidance, not medical advice.

## GenAI

Gemini (the free Google AI Studio key in `GEMINI_API_KEY`) turns the rule-based plan into a short explanation in English and Hindi, and answers one follow-up question.

- Code decides the plan and every number. Gemini only explains them.
- Every reply is checked. If it contains any number not in the receipt or plan, any number spelled as words, or any health or medical claim, it is discarded and the plain template text is shown instead.
- With no key, the app works with template text.

## Run locally

Requires Node.js 18 or newer. There are no dependencies to install.

```bash
cp .env.example .env      # optional: add GEMINI_API_KEY and DATAGOV_API_KEY
npm start                 # or: node server.js
```

Then open **http://localhost:3000**.

Run the tests:

```bash
npm test
```

## Deploy (free)

The repo includes `render.yaml` for Render's free Node web service. The hosted app runs in Render's **Oregon** region. Google's Gemini API refuses calls from Render's Singapore region ("User location is not supported"), so do not switch it back to Singapore.

1. Push the repo to GitHub.
2. In Render, create a new Blueprint from the repo. Render reads `render.yaml`.
3. Set `GEMINI_API_KEY` and, if you want Live mode, `DATAGOV_API_KEY` in the Render dashboard. Do not commit them.
4. Health check: `/api/config`.

Any Node host works the same way: run `npm start`, and set `PORT` if the host requires it. Keys are read only from environment variables. `.env` is git-ignored.

## Environment variables

See `.env.example`.

| Variable | Needed for | If missing |
|---|---|---|
| `GEMINI_API_KEY` | Gemini explanations and follow-up | Template text |
| `GEMINI_MODEL` | Optional model override (default `gemini-3.5-flash-lite`; `gemini-2.5-flash` returned HTTP 404 for the key used in testing) | — |
| `DATAGOV_API_KEY` | Live mode | Replay with stale label |
| `PORT` | Local port (default 3000) | — |

## Judge walkthrough

1. **Your area.** Open the app. The nearest stations for Rohini are shown, with the replay label. Tikri Kalan is not in the nearby list, but the city spread shows the range across Delhi (DTU 423 vs NSIT Dwarka 146). Switch Live mode on to see the stale fallback when there is no key.
2. **Your family routine.** Click *Demo input*. The school drop is fixed. The evening park walk is a 30-minute flexible outdoor activity. The pharmacy and sabzi mandi errands are both shareable car trips.
3. **Your SmogShift plan.** Accept or reject each change and watch the receipt change: 30 fewer outdoor minutes and 1 fewer car trip for the demo family. Turn off "family allows moving flexible outdoor items indoors" or the share ticks in the routine, and only that change disappears. Ask a follow-up question.

## Project layout

```
server.js                  Node server: static files, readings, live mode, Gemini routes
lib/readings.js            CSV parsing, nearest stations, city spread
lib/live.js                data.gov.in live call with staleness check
lib/gemini.js              Gemini explanation, guard and template fallback
public/js/planner.js       Pure planner and receipt (shared by browser and tests)
public/js/app.js           Three-screen UI
public/css/styles.css      Styles
data/replay_2026-12-05_2000.csv   Recorded CPCB replay
data/indoor_tips.json      Vetted indoor and sustainable tips
test/                      node:test suites
docs/screens/              Screenshots of the three screens
```

Built by Neeraj Kumar.
