'use strict';
// GenAI layer. Gemini explains the rule-based plan in English and Hindi, and answers one follow-up.
// Code decides the plan and the numbers. Gemini only words them.
// Every reply is checked. Anything unexpected is discarded and the template text is shown instead:
//   - a number that is not in the receipt or plan, or a number written as words
//   - a health or medical claim
//   - Hindi that contains Latin-script words beyond the user's own names and "km"

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

const HEALTH_WORDS = new RegExp(
  [
    'health', 'healthy', 'lung', 'asthma', 'breath', 'disease', 'medical', 'medicine', 'doctor',
    'symptom', 'cough', 'cancer', 'heart', 'illness', 'sick', 'safe', 'protect', 'exposure',
    'toxic', 'death', 'die', 'clean air', 'pm2', 'pm 2', 'emission', 'cure', 'treat',
    'स्वास्थ्य', 'सेहत', 'बीमार', 'फेफड़', 'दमा', 'डॉक्टर', 'सुरक्षित', 'बीमारी',
  ].join('|'),
  'i',
);

// Number words are never allowed: the receipt is written in digits.
// "one" and "एक" are left out because they are everyday words too.
const NUMBER_WORDS = [
  'zero', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'thirty',
  'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety', 'hundred', 'thousand', 'million', 'lakh', 'crore',
  'dozen', 'half', 'double', 'triple', 'percent',
];
const NUMBER_WORDS_HI = ['दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ', 'दस', 'बीस', 'तीस', 'सौ', 'हज़ार', 'लाख', 'करोड़', 'आधा'];
const NUMBER_WORD_RE = new RegExp(`\\b(${NUMBER_WORDS.join('|')})\\b|${NUMBER_WORDS_HI.join('|')}`, 'i');
const DEVANAGARI = /[ऀ-ॿ]/;

function numbersIn(text) {
  const found = String(text).match(/\d+(?:\.\d+)?/g) || [];
  return found.map((n) => String(Number(n)));
}

function latinWords(text) {
  return String(text).match(/[A-Za-z][A-Za-z0-9.]*/g) || [];
}

// Every number that may appear: those in the receipt and plan (absolute values too).
function allowedNumbers(plan) {
  const bag = JSON.stringify({
    receipt: plan.receipt,
    changes: (plan.changes || []).map((c) => ({ t: c.title, d: c.detail, delta: c.delta })),
  });
  const set = new Set(numbersIn(bag));
  numbersIn(bag).forEach((n) => set.add(String(Math.abs(Number(n)))));
  return set;
}

// Latin words that are allowed inside Hindi: the user's own activity and errand names, plus units.
function allowedLatin(plan) {
  const bag = JSON.stringify({
    fixed: (plan.fixed || []).map((f) => f.name),
    titles: (plan.changes || []).map((c) => c.title),
  });
  const set = new Set(['km', 'PM2.5', 'HEPA', 'AC', 'LPG', 'NCDC', 'CPCB']);
  (latinWords(bag)).forEach((w) => set.add(w));
  return set;
}

// Returns { ok, reason }.
function guard(text, allowed, { lang = 'en', latin = new Set() } = {}) {
  if (!text || typeof text !== 'string' || text.trim().length < 2) return { ok: false, reason: 'empty' };
  if (HEALTH_WORDS.test(text)) return { ok: false, reason: 'health-claim' };
  const word = NUMBER_WORD_RE.exec(text);
  if (word) return { ok: false, reason: 'number-word:' + word[0] };
  const bad = numbersIn(text).filter((n) => !allowed.has(n));
  if (bad.length) return { ok: false, reason: 'extra-number:' + bad.join(',') };
  if (lang === 'hi') {
    if (!DEVANAGARI.test(text)) return { ok: false, reason: 'hindi-missing' };
    const foreign = latinWords(text).filter((w) => !latin.has(w) && !latin.has(w.replace(/\.$/, '')));
    if (foreign.length) return { ok: false, reason: 'english-in-hindi:' + foreign.slice(0, 3).join(',') };
  }
  return { ok: true };
}

// ---------- Template text (always available; used whenever Gemini is missing or fails the guard) ----------
const endS = (s, mark = '.') => {
  const t = String(s).trim();
  return /[.!?।]$/.test(t) ? t : t + mark;
};

function templateExplain(plan) {
  const r = plan.receipt;
  const applied = (plan.changes || []).filter((c) => c.accepted && !['indoor-hack', 'sustainable'].includes(c.group));
  const tips = plan.tipsPicked || [];
  const b = r.before;
  const a = r.after;
  const en = [
    endS(plan.fixedLine.en),
    applied.length ? 'Accepted changes:' : 'No routine changes accepted yet.',
    ...applied.map((c) => `- ${endS(c.title)}`),
    ...(tips.length ? ['Indoor and sustainable tips you picked:', ...tips.map((t) => `- ${endS(t.title)}`)] : []),
    `Car trips: ${b.carTrips} → ${a.carTrips} (${r.lines.en[0]}). Km driven: ${b.kmDriven} → ${a.kmDriven} (${r.lines.en[1]}). Outdoor minutes: ${b.outdoorMinutes} → ${a.outdoorMinutes} (${r.lines.en[2]}).`,
    'These numbers describe your routine only.',
  ].join('\n');
  const hi = [
    endS(plan.fixedLine.hi),
    applied.length ? 'स्वीकृत बदलाव:' : 'अभी कोई दिनचर्या बदलाव स्वीकार नहीं किया गया है।',
    ...applied.map((c) => `- ${endS(c.titleHi, '।')}`),
    ...(tips.length ? ['आपके चुने हुए घर के अंदर और टिकाऊ सुझाव:', ...tips.map((t) => `- ${endS(t.titleHi, '।')}`)] : []),
    `कार यात्राएँ: ${b.carTrips} → ${a.carTrips} (${r.lines.hi[0]})। कुल किलोमीटर: ${b.kmDriven} → ${a.kmDriven} (${r.lines.hi[1]})। बाहर के मिनट: ${b.outdoorMinutes} → ${a.outdoorMinutes} (${r.lines.hi[2]})।`,
    'ये संख्याएँ केवल आपकी दिनचर्या दिखाती हैं।',
  ].join('\n');
  return { en, hi };
}

function templateAnswer(question, plan) {
  if (HEALTH_WORDS.test(question || '')) {
    return {
      en: 'SmogShift does not measure health, exposure or emissions. It only counts car trips, km driven and outdoor minutes in your routine. See the receipt above.',
      hi: 'SmogShift स्वास्थ्य, संपर्क या उत्सर्जन नहीं मापता। यह केवल आपकी दिनचर्या की कार यात्राएँ, कुल किलोमीटर और बाहर के मिनट गिनता है। ऊपर की रसीद देखें।',
    };
  }
  const r = plan.receipt;
  return {
    en: `I can only explain the numbers in your receipt. Car trips go from ${r.before.carTrips} to ${r.after.carTrips}, and outdoor minutes from ${r.before.outdoorMinutes} to ${r.after.outdoorMinutes}. Ask about a specific change and I will explain it from the receipt.`,
    hi: `मैं केवल आपकी रसीद की संख्याएँ समझा सकता हूँ। कार यात्राएँ ${r.before.carTrips} से ${r.after.carTrips} और बाहर के मिनट ${r.before.outdoorMinutes} से ${r.after.outdoorMinutes} हो जाते हैं। किसी खास बदलाव के बारे में पूछें, मैं उसे रसीद से समझाऊँगा।`,
  };
}

// ---------- Gemini calls ----------
// Keys pasted into a dashboard often carry spaces or line breaks. Strip them all before use.
function cleanKey(k) {
  return String(k || '').replace(/\s+/g, '');
}

// Removes the key from any text before it is logged, returned or shown.
function redact(text, key) {
  let t = String(text == null ? '' : text);
  if (key) t = t.split(key).join('[KEY]');
  return t.slice(0, 240);
}

// Short, safe reason for the UI badge. Based on Google's status and message only.
function reasonFor(httpStatus, googleStatus, googleMessage) {
  const msg = String(googleMessage || '');
  if (/api key not valid|API_KEY_INVALID|API key expired/i.test(msg) || googleStatus === 'API_KEY_INVALID') return 'API key not valid';
  if (/location|not supported in your|region/i.test(msg)) return 'location not supported';
  if (httpStatus === 403 || googleStatus === 'PERMISSION_DENIED') return 'API not enabled or key lacks access';
  if (httpStatus === 429 || googleStatus === 'RESOURCE_EXHAUSTED') return 'rate limit or quota reached';
  if (httpStatus === 404) return 'model not found';
  if (httpStatus === 503) return 'Gemini is busy, try again';
  if (httpStatus === 400) return 'request rejected by Gemini';
  return `Gemini error ${httpStatus || 'unknown'}`;
}

class GeminiError extends Error {
  constructor({ httpStatus, googleStatus, googleMessage, reason, model }) {
    super(`HTTP ${httpStatus}`);
    this.name = 'GeminiError';
    this.httpStatus = httpStatus;
    this.googleStatus = googleStatus;
    this.googleMessage = googleMessage;
    this.reason = reason;
    this.model = model;
  }
}

async function callGemini({ apiKey, prompt, fetchImpl = globalThis.fetch, model = MODEL }) {
  const key = cleanKey(apiKey);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
    }),
  });
  if (!res.ok) {
    let err = {};
    try {
      const b = await res.json();
      err = (b && b.error) || {};
    } catch (e) {
      err = {};
    }
    const googleMessage = err.message ? redact(err.message, key) : null;
    const googleStatus = err.status || null;
    throw new GeminiError({
      httpStatus: res.status,
      googleStatus,
      googleMessage,
      reason: reasonFor(res.status, googleStatus, googleMessage),
      model,
    });
  }
  const body = await res.json();
  const text = body && body.candidates && body.candidates[0] && body.candidates[0].content.parts[0].text;
  return JSON.parse(text);
}

function planData(plan) {
  return {
    fixedLine: plan.fixedLine,
    changes: plan.changes.filter((c) => c.accepted).map((c) => ({ title: c.title, titleHi: c.titleHi, detail: c.detail, detailHi: c.detailHi })),
    tipsPicked: (plan.tipsPicked || []).map((t) => ({ title: t.title, titleHi: t.titleHi })),
    receiptLines: plan.receipt.lines,
    receipt: { before: plan.receipt.before, after: plan.receipt.after, delta: plan.receipt.delta },
  };
}

function explainPrompt(plan) {
  return [
    'You are SmogShift. Explain the family plan below in warm, simple English ("en") and Hindi ("hi").',
    'Rules:',
    '- Use ONLY the numbers in DATA. Do not add any number, unit or date. Never write numbers as words.',
    '- Never make any health, medical, exposure, emission or air-quality claim. Do not mention PM2.5 values.',
    '- Hindi must be written entirely in Devanagari. Keep only the activity and errand names exactly as given, and "km".',
    '- Keep each language to at most 4 short sentences. Do not use a double full stop.',
    '- The "fixedLine" text must be used as it is, not replaced with a different sentence.',
    'Return JSON: {"en": "...", "hi": "..."}',
    'DATA:',
    JSON.stringify(planData(plan)),
  ].join('\n');
}

// Logs the status and Google's message (never the key) and returns template text with a short reason.
function failure(err, fallback) {
  if (err && err.name === 'GeminiError') {
    console.error(`[gemini] model=${err.model} http=${err.httpStatus} status=${err.googleStatus || '-'} message=${err.googleMessage || '-'}`);
    return { source: 'template', ...fallback, note: 'Gemini unavailable: ' + err.reason, httpStatus: err.httpStatus, googleStatus: err.googleStatus, reason: err.reason };
  }
  console.error('[gemini] request failed:', err && err.code ? err.code : 'network error');
  return { source: 'template', ...fallback, note: 'Gemini unavailable: network error', reason: 'network error' };
}

// Plain words for the guard result, shown in the "What was sent to Gemini" panel.
const PLAIN_REASON = [
  [/^extra-number/, 'number not in the receipt'],
  [/^number-word/, 'number written as words'],
  [/^health-claim/, 'health or medical claim'],
  [/^english-in-hindi/, 'English words in the Hindi text'],
  [/^hindi-missing/, 'Hindi text missing'],
  [/^empty/, 'empty reply'],
];
function plainReason(reason) {
  const hit = PLAIN_REASON.find(([re]) => re.test(String(reason || '')));
  return hit ? hit[1] : 'reply did not pass the checks';
}

// What was sent, what came back, and how the guard judged it. The prompt holds only the routine and receipt.
function debugInfo({ prompt, raw, en, hi, passed }) {
  return {
    prompt: prompt || null,
    rawReply: raw || null,
    verdict: passed
      ? 'Passed: every number matches the receipt'
      : `Rejected: ${plainReason((en && en.reason) || (hi && hi.reason))}, template text shown`,
  };
}

// The same guard, run on a fixed sample reply that claims a number the receipt does not have.
const SAMPLE_BAD_REPLY = {
  en: 'Car trips fall by 5 fewer car trips, so the family saves a lot.',
  hi: 'कार यात्राएँ 5 कम हो जाती हैं।',
};
function sampleGuard(plan) {
  const allowed = allowedNumbers(plan);
  const latin = allowedLatin(plan);
  const en = guard(SAMPLE_BAD_REPLY.en, allowed, { lang: 'en' });
  const hi = guard(SAMPLE_BAD_REPLY.hi, allowed, { lang: 'hi', latin });
  const passed = en.ok && hi.ok;
  return {
    sample: SAMPLE_BAD_REPLY,
    passed,
    verdict: passed
      ? 'Sample bad reply · Passed (unexpected)'
      : `Sample bad reply · Rejected: ${plainReason(en.reason || hi.reason)} · template text shown`,
  };
}

async function explain(plan, { apiKey, fetchImpl, model } = {}) {
  const fallback = templateExplain(plan);
  const prompt = explainPrompt(plan);
  if (!apiKey) {
    return {
      source: 'template',
      ...fallback,
      note: 'No Gemini key set.',
      debug: { prompt: null, rawReply: null, verdict: 'Gemini not called, template text shown' },
    };
  }
  try {
    const reply = await callGemini({ apiKey, prompt, fetchImpl, model });
    const allowed = allowedNumbers(plan);
    const latin = allowedLatin(plan);
    const en = guard(reply.en, allowed, { lang: 'en' });
    const hi = guard(reply.hi, allowed, { lang: 'hi', latin });
    const passed = en.ok && hi.ok;
    const debug = debugInfo({ prompt, raw: JSON.stringify(reply, null, 2), en, hi, passed });
    if (passed) return { source: 'gemini', model: model || MODEL, en: reply.en, hi: reply.hi, debug };
    return { source: 'template', ...fallback, note: `Gemini reply discarded (${en.reason || hi.reason}).`, debug };
  } catch (err) {
    const out = failure(err, fallback);
    out.debug = { prompt, rawReply: null, verdict: `No reply: ${out.reason || 'call failed'}, template text shown` };
    return out;
  }
}

async function ask(question, plan, { apiKey, fetchImpl, model } = {}) {
  const fallback = templateAnswer(question, plan);
  if (!apiKey) return { source: 'template', ...fallback, note: 'No Gemini key set.' };
  const prompt = [
    'You are SmogShift. Answer the family question in English ("en") and Hindi ("hi"), in at most 3 short sentences each.',
    'Use ONLY numbers from DATA. Never write numbers as words. Never make health, medical, exposure, emission or air-quality claims.',
    'Hindi must be entirely Devanagari, except names exactly as given in DATA and "km".',
    'If the question is outside the data, say so plainly.',
    'Return JSON: {"en": "...", "hi": "..."}',
    `QUESTION: ${String(question).slice(0, 300)}`,
    'DATA:',
    JSON.stringify(planData(plan)),
  ].join('\n');
  try {
    const reply = await callGemini({ apiKey, prompt, fetchImpl, model });
    const allowed = allowedNumbers(plan);
    const latin = allowedLatin(plan);
    const en = guard(reply.en, allowed, { lang: 'en' });
    const hi = guard(reply.hi, allowed, { lang: 'hi', latin });
    if (en.ok && hi.ok) return { source: 'gemini', model: model || MODEL, en: reply.en, hi: reply.hi };
    return { source: 'template', ...fallback, note: `Gemini reply discarded (${en.reason || hi.reason}).` };
  } catch (err) {
    return failure(err, fallback);
  }
}

module.exports = {
  GeminiError, cleanKey, redact, reasonFor, failure, sampleGuard, SAMPLE_BAD_REPLY, plainReason, debugInfo,
  MODEL, HEALTH_WORDS, NUMBER_WORD_RE, numbersIn, allowedNumbers, allowedLatin, guard,
  templateExplain, templateAnswer, callGemini, explainPrompt, explain, ask,
};
