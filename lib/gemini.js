'use strict';
// GenAI layer. Gemini explains the rule-based plan in English and Hindi, and answers one follow-up.
// Code decides the plan and the numbers. Gemini only words them.
// Every reply is checked: an unexpected number, or any health or medical claim, is discarded
// and the plain template text is shown instead. With no key, the template is used.

const MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

const HEALTH_WORDS = new RegExp(
  [
    'health', 'healthy', 'lung', 'asthma', 'breath', 'disease', 'medical', 'medicine', 'doctor',
    'symptom', 'cough', 'cancer', 'heart', 'illness', 'sick', 'safe', 'protect', 'exposure',
    'toxic', 'death', 'die', 'clean air', 'pm2', 'pm 2', 'emission', 'cure', 'treat',
    'स्वास्थ्य', 'सेहत', 'बीमार', 'फेफड़', 'दमा', 'डॉक्टर', 'सुरक्षित', 'बीमारी',
  ].join('|'),
  'i',
);

// Number words are treated as numbers too, so "Seven trips" is caught the same as "7 trips".
// "one" and "एक" are left out: they are everyday words as often as they are counts.
const NUMBER_WORDS = [
  'zero', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'thirty',
  'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety', 'hundred', 'thousand', 'million', 'lakh', 'crore',
  'dozen', 'half', 'double', 'triple', 'percent',
];
const NUMBER_WORDS_HI = ['दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ', 'दस', 'बीस', 'तीस', 'सौ', 'हज़ार', 'लाख', 'करोड़', 'आधा'];
const NUMBER_WORD_RE = new RegExp(`\\b(${NUMBER_WORDS.join('|')})\\b|${NUMBER_WORDS_HI.join('|')}`, 'i');

function numbersIn(text) {
  const found = String(text).match(/\d+(?:\.\d+)?/g) || [];
  return found.map((n) => String(Number(n)));
}

// Every number that is allowed to appear in an explanation: those in the receipt and plan.
function allowedNumbers(plan) {
  const bag = JSON.stringify({
    receipt: plan.receipt,
    changes: (plan.changes || []).map((c) => ({ t: c.title, d: c.detail, delta: c.delta })),
    readings: plan.readings || null,
  });
  const set = new Set(numbersIn(bag));
  // Also allow absolute values, since the receipt stores deltas as negatives.
  numbersIn(bag).forEach((n) => set.add(String(Math.abs(Number(n)))));
  return set;
}

// Returns { ok, reason }. Ok only when every number is allowed, and no health claim appears.
// Number words are never allowed: the receipt is written in digits, so any spelled-out count is a new number.
function guard(text, allowed) {
  if (!text || typeof text !== 'string' || text.trim().length < 2) return { ok: false, reason: 'empty' };
  if (HEALTH_WORDS.test(text)) return { ok: false, reason: 'health-claim' };
  const word = NUMBER_WORD_RE.exec(text);
  if (word) return { ok: false, reason: 'number-word:' + word[0] };
  const bad = numbersIn(text).filter((n) => !allowed.has(n));
  if (bad.length) return { ok: false, reason: 'extra-number:' + bad.join(',') };
  return { ok: true };
}

function fmtDelta(n, unit) {
  const sign = n > 0 ? '+' : '';
  return `${sign}${n} ${unit}`;
}

// Plain template text. Always available, and used whenever Gemini is missing or its reply fails the guard.
function templateExplain(plan) {
  const r = plan.receipt;
  const applied = (plan.changes || []).filter((c) => c.accepted);
  const changeLinesEn = applied.length
    ? applied.map((c) => `- ${c.title}.`).join('\n')
    : '- No changes accepted yet.';
  const changeLinesHi = applied.length
    ? applied.map((c) => `- ${c.title}।`).join('\n')
    : '- अभी कोई बदलाव स्वीकार नहीं किया गया है।';
  const en =
    `School drop stays fixed. Accepted changes:\n${changeLinesEn}\n` +
    `Car trips: ${r.before.carTrips} → ${r.after.carTrips} (${fmtDelta(r.delta.carTrips, 'trips')}). ` +
    `Km driven: ${r.before.kmDriven} → ${r.after.kmDriven} (${fmtDelta(r.delta.kmDriven, 'km')}). ` +
    `Outdoor minutes: ${r.before.outdoorMinutes} → ${r.after.outdoorMinutes} (${fmtDelta(r.delta.outdoorMinutes, 'min')}). ` +
    'These numbers describe your routine only.';
  const hi =
    `स्कूल ड्रॉप तय रहता है। स्वीकृत बदलाव:\n${changeLinesHi}\n` +
    `कार यात्राएँ: ${r.before.carTrips} → ${r.after.carTrips} (${fmtDelta(r.delta.carTrips, 'यात्राएँ')})। ` +
    `कुल किलोमीटर: ${r.before.kmDriven} → ${r.after.kmDriven} (${fmtDelta(r.delta.kmDriven, 'km')})। ` +
    `बाहर के मिनट: ${r.before.outdoorMinutes} → ${r.after.outdoorMinutes} (${fmtDelta(r.delta.outdoorMinutes, 'मिनट')})। ` +
    'ये संख्याएँ केवल आपकी दिनचर्या दिखाती हैं।';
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
    hi: `मैं केवल आपकी रसीद की संख्याएँ समझा सकता हूँ। कार यात्राएँ ${r.before.carTrips} से ${r.after.carTrips} हो जाती हैं, और बाहर के मिनट ${r.before.outdoorMinutes} से ${r.after.outdoorMinutes}।`,
  };
}

async function callGemini({ apiKey, prompt, fetchImpl = globalThis.fetch, model = MODEL }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
    }),
  });
  if (!res.ok) throw new Error('gemini-http-' + res.status);
  const body = await res.json();
  const text = body && body.candidates && body.candidates[0] && body.candidates[0].content.parts[0].text;
  return JSON.parse(text);
}

function explainPrompt(plan) {
  return [
    'You are SmogShift. Explain the family plan below in warm, simple English and Hindi.',
    'Use ONLY the numbers that appear in the data. Do not add any number, unit or date.',
    'Never make any health, medical, exposure, emission or air-quality claim.',
    'Do not mention PM2.5 values. Keep each language to 3 short sentences.',
    'Return JSON: {"en": "...", "hi": "..."}',
    'DATA:',
    JSON.stringify({ changes: plan.changes.filter((c) => c.accepted).map((c) => ({ title: c.title, detail: c.detail })), receipt: plan.receipt }),
  ].join('\n');
}

async function explain(plan, { apiKey, fetchImpl } = {}) {
  const fallback = templateExplain(plan);
  if (!apiKey) return { source: 'template', ...fallback, note: 'No Gemini key set.' };
  try {
    const reply = await callGemini({ apiKey, prompt: explainPrompt(plan), fetchImpl });
    const allowed = allowedNumbers(plan);
    const en = guard(reply.en, allowed);
    const hi = guard(reply.hi, allowed);
    if (en.ok && hi.ok) return { source: 'gemini', en: reply.en, hi: reply.hi };
    return { source: 'template', ...fallback, note: `Gemini reply discarded (${en.reason || hi.reason}).` };
  } catch (err) {
    return { source: 'template', ...fallback, note: 'Gemini unavailable; showing template text.' };
  }
}

async function ask(question, plan, { apiKey, fetchImpl } = {}) {
  const fallback = templateAnswer(question, plan);
  if (!apiKey) return { source: 'template', ...fallback, note: 'No Gemini key set.' };
  const prompt = [
    'You are SmogShift. Answer the family question in English and Hindi, in at most 3 short sentences.',
    'Use ONLY numbers from DATA. Never make health, medical, exposure, emission or air-quality claims.',
    'If the question is outside the data, say so plainly.',
    'Return JSON: {"en": "...", "hi": "..."}',
    `QUESTION: ${String(question).slice(0, 300)}`,
    'DATA:',
    JSON.stringify({ changes: plan.changes.filter((c) => c.accepted).map((c) => ({ title: c.title })), receipt: plan.receipt }),
  ].join('\n');
  try {
    const reply = await callGemini({ apiKey, prompt, fetchImpl });
    const allowed = allowedNumbers(plan);
    const en = guard(reply.en, allowed);
    const hi = guard(reply.hi, allowed);
    if (en.ok && hi.ok) return { source: 'gemini', en: reply.en, hi: reply.hi };
    return { source: 'template', ...fallback, note: `Gemini reply discarded (${en.reason || hi.reason}).` };
  } catch (err) {
    return { source: 'template', ...fallback, note: 'Gemini unavailable; showing template text.' };
  }
}

module.exports = { MODEL, HEALTH_WORDS, numbersIn, allowedNumbers, guard, templateExplain, templateAnswer, callGemini, explainPrompt, explain, ask };
