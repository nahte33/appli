// Santé = Oura uniquement. Calendrier = entraînements de l'Apple Watch uniquement.
// Aucune dépendance au navigateur : ce fichier est testé avec `npm test`.

export const SCORES = [
  { k: "readiness", label: "Récupération" },
  { k: "sleepScore", label: "Sommeil" },
  { k: "activityScore", label: "Activité" },
];
export const METRICS = [
  { k: "sleep", label: "Sommeil", unit: "h", fmt: "hours" },
  { k: "hrv", label: "Variabilité cardiaque", unit: "ms", dec: 0 },
  { k: "rhr", label: "Fréquence cardiaque au repos", unit: "bpm", dec: 0 },
  { k: "resp", label: "Fréquence respiratoire", unit: "/min", dec: 1 },
  { k: "spo2", label: "Oxygène sanguin", unit: "%", dec: 0 },
  { k: "temp", label: "Écart de température", unit: "°C", dec: 1, signed: true },
  { k: "steps", label: "Pas", unit: "", dec: 0, cumul: true },
  { k: "energy", label: "Calories actives", unit: "kcal", dec: 0, cumul: true },
];

export const emptyStore = () => ({ oura: {}, workouts: {} });

const num = (v) => {
  if (v && typeof v === "object") v = v.qty;
  if (v == null || v === "") return null;
  v = Number(v);
  return Number.isFinite(v) ? v : null;
};
const dayOf = (s) => (/^\d{4}-\d{2}-\d{2}/.test(s || "") ? s.slice(0, 10) : null);

// "2026-10-04 18:05:00 +0200" (Health Auto Export) ou ISO 8601 (Oura) → millisecondes
export function toMs(s) {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(s || "");
  if (!m) return null;
  const z = m[3] ? (m[3] === "Z" ? "Z" : m[3].replace(/^(...):?(..)$/, "$1:$2")) : "";
  const t = Date.parse(`${m[1]}T${m[2]}${z}`);
  return Number.isNaN(t) ? null : t;
}

// ---------- entraînements Apple Watch, via Health Auto Export ----------
export function parseApple(json) {
  const d = json?.data ?? json ?? {};
  const out = emptyStore();
  for (const w of d.workouts || []) {
    const day = dayOf(w.start);
    const start = toMs(w.start);
    if (!day || start == null) continue;
    let end = toMs(w.end);
    const dur = num(w.duration);
    if (end == null) end = start + (dur || 0) * 1000;
    const e = w.activeEnergyBurned ?? w.activeEnergy;
    let kcal = num(e);
    if (kcal != null && String(e?.units || "").toLowerCase() === "kj") kcal /= 4.184;
    let km = num(w.distance);
    const du = String(w.distance?.units || "km").toLowerCase();
    if (km != null) km = du === "mi" ? km * 1.609344 : du === "m" ? km / 1000 : km;
    const id = w.id || w.name + "|" + w.start;
    out.workouts[id] = {
      id, name: String(w.name || "Autre"), day, time: w.start.slice(11, 16),
      start, end, min: dur ? dur / 60 : (end - start) / 60000, kcal, km,
    };
  }
  return out;
}

// ---------- Oura ----------
export function parseOura(json) {
  const out = emptyStore();
  const o = out.oura;
  const put = (k, day, v) => { v = num(v); if (day && v != null) (o[k] ||= {})[day] = v; };
  for (const x of json.daily_sleep || []) put("sleepScore", x.day, x.score);
  for (const x of json.daily_readiness || []) {
    put("readiness", x.day, x.score);
    put("temp", x.day, x.temperature_deviation);
  }
  for (const x of json.daily_activity || []) {
    put("activityScore", x.day, x.score);
    put("steps", x.day, x.steps);
    put("energy", x.day, x.active_calories);
  }
  for (const x of json.daily_spo2 || []) put("spo2", x.day, x.spo2_percentage?.average || null);
  const nights = {}; // la nuit la plus longue de chaque jour, siestes exclues
  for (const x of json.sleep || []) {
    if (x.type !== "long_sleep") continue;
    if (!nights[x.day] || x.total_sleep_duration > nights[x.day].total_sleep_duration) nights[x.day] = x;
  }
  for (const x of Object.values(nights)) {
    if (x.total_sleep_duration) put("sleep", x.day, x.total_sleep_duration / 3600);
    put("hrv", x.day, x.average_hrv);
    put("rhr", x.day, x.lowest_heart_rate);
    put("resp", x.day, x.average_breath);
  }
  return out;
}

export function parseFile(json) {
  const d = json?.data ?? json;
  if (Array.isArray(d?.workouts)) return parseApple(json);
  if (["daily_sleep", "sleep", "daily_readiness", "daily_activity"].some((k) => Array.isArray(json?.[k])))
    return parseOura(json);
  throw new Error("format non reconnu (attendu : entraînements de Health Auto Export, ou données Oura)");
}

export function mergeInto(store, add) {
  for (const [k, days] of Object.entries(add.oura)) Object.assign((store.oura[k] ||= {}), days);
  Object.assign(store.workouts, add.workouts);
  return store;
}

// ---------- types d'entraînement ----------
const TYPES = [
  ["Musculation", "🏋️", /strength|muscul|weight|halt[eé]ro|force|core training|gainage/],
  ["HIIT", "🔥", /hiit|high.?intensity|cross.?(training|fit)|fractionn|intervall/],
  ["Gymnastique", "🤸", /gymnast|callisth|calisth|freestyle|street.?workout/],
  ["Course", "🏃", /\brun|jog|trail|course/],
  ["Vélo", "🚴", /cycl|bik|v[eé]lo|vtt/],
  ["Natation", "🏊", /swim|nata|nage|piscine/],
  ["Marche", "🚶", /walk|march/],
  ["Randonnée", "🥾", /hik|rando/],
  ["Yoga & mobilité", "🧘", /yoga|pilates|stretch|flexib|[eé]tir|mobil|souplesse|cool.?down|r[eé]cup/],
  ["Escalade", "🧗", /climb|escalad|boulder/],
  ["Sport collectif", "⚽", /foot|soccer|basket|rugby|hand.?ball|volley|hockey/],
  ["Raquette", "🎾", /tennis|padel|badminton|squash|racket|raquette/],
  ["Combat", "🥊", /box|martial|judo|karat|mma|lutte|wrestl|combat/],
  ["Rameur", "🚣", /row|rameur|aviron/],
  ["Elliptique", "🌀", /ellipti/],
  ["Danse", "💃", /danc|dans/],
];
export function typeOf(name) {
  const s = String(name || "").toLowerCase().replace(/_/g, " ").trim();
  for (const [label, icon, re] of TYPES) if (re.test(s)) return { label, icon };
  if (!s || /^(other|autre)/.test(s)) return { label: "Autre", icon: "💪" };
  return { label: s[0].toUpperCase() + s.slice(1), icon: "💪" };
}

// Séances triées. Si deux séances du même type se chevauchent (une autre app a
// recopié la même dans Apple Santé), une seule compte.
export function listWorkouts(all) {
  const kept = [];
  for (const w of Object.values(all).sort((a, b) => a.start - b.start)) {
    const type = typeOf(w.name);
    const twin = kept.some((x) => x.type.label === type.label &&
      Math.min(x.end, w.end) - Math.max(x.start, w.start) > 0.5 * Math.min(x.end - x.start, w.end - w.start));
    if (!twin) kept.push({ ...w, type });
  }
  return kept;
}

export const mondayOf = (day) => addDays(day, -((new Date(day + "T12:00:00Z").getUTCDay() + 6) % 7));

// Temps par activité pour la semaine (lundi → dimanche) qui contient ce jour, du plus long au plus court.
export function weekTotals(workouts, day) {
  const from = mondayOf(day), to = addDays(from, 6), tot = {};
  for (const w of workouts) {
    if (w.day < from || w.day > to) continue;
    const t = (tot[w.type.label] ||= { ...w.type, n: 0, min: 0 });
    t.n++; t.min += w.min;
  }
  return Object.values(tot).sort((a, b) => b.min - a.min);
}

// Une couleur par type, jamais partagée, qui ne change plus une fois attribuée.
export const PALETTE = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647",
  "#0b4f6c", "#8a5a2b", "#a8c93a", "#8d99ae", "#7a1f5c", "#5fd0ee", "#4a4a4a", "#c9a7f5"];
const EXTRA = ["#9aa0a6", "#2e2a72", "#b5651d", "#ffb3a7"]; // « Autre » et types inconnus
export function assignColors(labels, saved = {}) {
  const out = { ...saved };
  const used = new Set(Object.values(out).map((c) => c.toLowerCase()));
  for (const l of labels) {
    if (out[l]) continue;
    // Un type connu a toujours la même couleur, dans l'app comme dans le widget.
    let c = PALETTE[TYPES.findIndex(([x]) => x === l)];
    if (!c || used.has(c)) c = EXTRA.find((x) => !used.has(x));
    for (let i = 0; !c || used.has(c); i++) c = "#" + ((i * 2654435 + 0x3a7f11) % 0xffffff).toString(16).padStart(6, "0");
    out[l] = c;
    used.add(c);
  }
  return out;
}
export function inkOn(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (L + 0.05) >= (L + 0.05) / 0.053 ? "#ffffff" : "#0b0b0b";
}

// ---------- lecture des mesures ----------
export const addDays = (day, n) => new Date(Date.parse(day + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
export const localDay = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function latest(store, k) {
  const days = store.oura[k] || {};
  const day = Object.keys(days).sort().pop();
  if (!day) return null;
  const prev = [];
  for (let i = 1; i <= 30; i++) { const v = days[addDays(day, -i)]; if (v != null) prev.push(v); }
  return { day, value: days[day], mean: prev.length >= 7 ? prev.reduce((x, y) => x + y, 0) / prev.length : null };
}

// Résumé pour le widget : dernières valeurs Oura et semaine d'entraînement en cours.
export function summary(store, today) {
  const last = (k) => { const l = latest(store, k); return l && { day: l.day, value: l.value }; };
  const week = weekTotals(listWorkouts(store.workouts), today);
  const colors = assignColors(week.map((t) => t.label));
  return {
    ...Object.fromEntries(["readiness", "sleepScore", "activityScore", "sleep", "hrv", "rhr"].map((k) => [k, last(k)])),
    week: week.map((t) => ({ label: t.label, icon: t.icon, min: Math.round(t.min), color: colors[t.label] })),
  };
}
