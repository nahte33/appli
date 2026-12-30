// Lecture et fusion des données Apple (Health Auto Export) et Oura (API v2).
// Aucune dépendance au navigateur : ce fichier est testé avec `npm test`.

export const METRICS = [
  { k: "sleep", label: "Sommeil", unit: "h", prefer: "oura", fmt: "hours" },
  { k: "hrv", label: "Variabilité cardiaque", unit: "ms", dec: 0, prefer: "oura",
    note: "Apple et Oura ne calculent pas la même chose (SDNN ponctuel d'un côté, rMSSD de la nuit de l'autre) : compare chaque courbe à elle-même, pas l'une à l'autre." },
  { k: "rhr", label: "Fréquence cardiaque au repos", unit: "bpm", dec: 0, prefer: "oura",
    note: "Oura donne la valeur la plus basse de la nuit, Apple une estimation sur la journée : un écart entre les deux est normal." },
  { k: "steps", label: "Pas", unit: "", dec: 0, prefer: "apple", cumul: true },
  { k: "energy", label: "Calories actives", unit: "kcal", dec: 0, prefer: "apple", cumul: true },
  { k: "spo2", label: "Oxygène sanguin", unit: "%", dec: 0, prefer: "oura" },
  { k: "resp", label: "Fréquence respiratoire", unit: "/min", dec: 1, prefer: "oura" },
  { k: "temp", label: "Écart de température", unit: "°C", dec: 1, prefer: "oura", signed: true },
  { k: "vo2", label: "VO₂ max", unit: "ml/kg/min", dec: 1, prefer: "apple" },
  { k: "weight", label: "Poids", unit: "kg", dec: 1, prefer: "apple" },
];
export const SCORES = [
  { k: "readiness", label: "Récupération" },
  { k: "sleepScore", label: "Sommeil" },
  { k: "activityScore", label: "Activité" },
];
export const SOURCES = { apple: "Apple Watch", oura: "Oura" };

export const emptyStore = () => ({ apple: {}, oura: {}, workouts: {} });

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

// ---------- Apple Watch, via Health Auto Export ----------
const APPLE = {
  heart_rate_variability: "hrv", heart_rate_variability_sdnn: "hrv",
  resting_heart_rate: "rhr", step_count: "steps", active_energy: "energy",
  blood_oxygen_saturation: "spo2", respiratory_rate: "resp",
  vo2_max: "vo2", vo2max: "vo2", weight_body_mass: "weight", body_mass: "weight",
};
export const APPLE_NAMES = [...Object.keys(APPLE), "sleep_analysis"];

export function parseApple(json) {
  const d = json?.data ?? json ?? {};
  const out = emptyStore();
  for (const m of d.metrics || []) {
    const name = String(m.name || "").toLowerCase();
    const units = String(m.units || "").toLowerCase();
    if (name === "sleep_analysis") {
      const days = (out.apple.sleep ||= {});
      for (const p of m.data || []) {
        const day = dayOf(p.date || p.sleepEnd || p.endDate);
        let v = num(p.totalSleep) || num(p.asleep) ||
          (num(p.core) || 0) + (num(p.deep) || 0) + (num(p.rem) || 0);
        if (!day || !v) continue;
        if (units.startsWith("min") || v > 24) v /= 60;
        days[day] = Math.max(days[day] || 0, v);
      }
      continue;
    }
    const k = APPLE[name];
    if (!k) continue;
    const by = {};
    for (const p of m.data || []) {
      const day = dayOf(p.date);
      let v = num(p.qty) ?? num(p.Avg);
      if (!day || v == null) continue;
      if (k === "energy" && units === "kj") v /= 4.184;
      if (k === "weight" && units.startsWith("lb")) v *= 0.45359237;
      if (k === "spo2" && v <= 1) v *= 100;
      (by[day] ||= []).push(v);
    }
    const days = (out.apple[k] ||= {});
    const sum = k === "steps" || k === "energy";
    for (const [day, a] of Object.entries(by)) {
      const t = a.reduce((x, y) => x + y, 0);
      days[day] = sum ? t : t / a.length;
    }
  }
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
    const id = `apple:${w.id || w.name + "|" + w.start}`;
    out.workouts[id] = {
      id, source: "apple", name: String(w.name || "Autre"), day, time: w.start.slice(11, 16),
      start, end, min: dur ? dur / 60 : (end - start) / 60000, kcal, km,
      hr: num(w.avgHeartRate) ?? num(w.heartRate?.avg),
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
  for (const w of json.workout || []) {
    const start = toMs(w.start_datetime), end = toMs(w.end_datetime);
    if (start == null || end == null) continue;
    const id = `oura:${w.id || w.activity + "|" + w.start_datetime}`;
    out.workouts[id] = {
      id, source: "oura", name: String(w.activity || "Autre"), day: w.day || dayOf(w.start_datetime),
      time: w.start_datetime.slice(11, 16), start, end, min: (end - start) / 60000,
      kcal: num(w.calories), km: num(w.distance) ? num(w.distance) / 1000 : null, hr: null,
    };
  }
  return out;
}

export function parseFile(json) {
  const d = json?.data ?? json;
  if (Array.isArray(d?.metrics) || Array.isArray(d?.workouts)) return parseApple(json);
  if (["daily_sleep", "sleep", "daily_readiness", "daily_activity", "workout"].some((k) => Array.isArray(json?.[k])))
    return parseOura(json);
  throw new Error("format non reconnu (attendu : JSON de Health Auto Export ou d'Oura)");
}

export function mergeInto(store, add) {
  for (const s of ["apple", "oura"])
    for (const [k, days] of Object.entries(add[s])) Object.assign((store[s][k] ||= {}), days);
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

// Une même séance est souvent vue par la montre ET par la bague : on n'en garde
// qu'une si elles se chevauchent sur au moins la moitié de la plus courte.
export function mergeWorkouts(all) {
  const kept = [];
  const list = Object.values(all).map((w) => ({ ...w, type: typeOf(w.name), sources: [w.source] }))
    .sort((a, b) => (a.source === b.source ? a.start - b.start : a.source === "apple" ? -1 : 1));
  for (const w of list) {
    const twin = kept.find((x) => {
      if (x.source === w.source && x.type.label !== w.type.label) return false;
      const shared = Math.min(x.end, w.end) - Math.max(x.start, w.start);
      return shared > 0 && shared >= 0.5 * Math.min(x.end - x.start, w.end - w.start);
    });
    if (!twin) { kept.push(w); continue; }
    if (!twin.sources.includes(w.source)) twin.sources.push(w.source);
    if (twin.type.label === "Autre") twin.type = w.type;
    for (const k of ["kcal", "km", "hr"]) twin[k] ??= w[k];
  }
  return kept.sort((a, b) => a.start - b.start);
}

// Une couleur par type, jamais partagée, qui ne change plus une fois attribuée.
export const PALETTE = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647",
  "#0b4f6c", "#8a5a2b", "#a8c93a", "#8d99ae", "#7a1f5c", "#5fd0ee", "#4a4a4a", "#c9a7f5"];
export function assignColors(labels, saved = {}) {
  const out = { ...saved };
  const used = new Set(Object.values(out).map((c) => c.toLowerCase()));
  for (const l of labels) {
    if (out[l]) continue;
    let c = PALETTE.find((x) => !used.has(x));
    for (let i = 0; !c || used.has(c); i++) {
      const n = (i * 2654435 + 0x3a7f11) % 0xffffff;
      c = "#" + n.toString(16).padStart(6, "0");
    }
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

const lastDay = (days) => Object.keys(days || {}).sort().pop();

// Dernière valeur, prise chez la source préférée sauf si elle a plus de 3 jours de retard.
export function latest(store, m) {
  const other = m.prefer === "oura" ? "apple" : "oura";
  const a = lastDay(store[m.prefer][m.k]), b = lastDay(store[other][m.k]);
  if (!a && !b) return null;
  const source = a && (!b || addDays(a, 3) >= b) ? m.prefer : other;
  const day = source === m.prefer ? a : b;
  const days = store[source][m.k];
  const prev = [];
  for (let i = 1; i <= 30; i++) { const v = days[addDays(day, -i)]; if (v != null) prev.push(v); }
  return { source, day, value: days[day], mean: prev.length >= 7 ? prev.reduce((x, y) => x + y, 0) / prev.length : null };
}
