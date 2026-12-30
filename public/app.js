import { METRICS, SCORES, SOURCES, emptyStore, parseApple, parseOura, parseFile, mergeInto, mergeWorkouts,
  assignColors, inkOn, addDays, localDay, latest } from "./core.js";

const $ = (id) => document.getElementById(id);
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

let store = read("store", emptyStore());
let colors = read("colors", {});
let meta = read("meta", {});
let token = read("token", "");
let demo = false, tab = "health", workouts = [];
let month = localDay().slice(0, 7), picked = localDay();

// Tout texte passe par textContent : les noms viennent de fichiers extérieurs.
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "class") e.className = v;
    else if (k === "style") Object.assign(e.style, v);
    else e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter((x) => x != null && x !== false));
  return e;
}
function s(tag, attrs = {}, ...kids) {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}

// ---------- formats ----------
const date = (day, o) => new Date(day + "T12:00:00").toLocaleDateString("fr-FR", o);
const short = (day) => date(day, { day: "numeric", month: "short" });
const hm = (min) => { min = Math.round(min); return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`; };
function fmt(m, v) {
  if (m.fmt === "hours") return hm(v * 60);
  const t = v.toLocaleString("fr-FR", { minimumFractionDigits: m.dec || 0, maximumFractionDigits: m.dec || 0, signDisplay: m.signed ? "exceptZero" : "auto" });
  return m.unit ? `${t} ${m.unit}` : t;
}
const when = (day) => { const t = localDay(); return day === t ? "aujourd'hui" : day === addDays(t, -1) ? "hier" : short(day); };

// ---------- santé ----------
function viewHealth() {
  const out = [];
  const scores = SCORES.map((x) => ({ ...x, l: latest(store, { k: x.k, prefer: "oura" }) })).filter((x) => x.l);
  if (scores.length) out.push(h("h2", {}, "Scores Oura sur 100"), h("div", { class: "scores" }, scores.map((x) =>
    h("button", { class: "card tile", onclick: () => openMetric({ k: x.k, label: `Score ${x.label.toLowerCase()}`, unit: "", dec: 0, prefer: "oura" }) },
      h("span", { class: "lab" }, x.label), h("span", { class: "val" }, String(Math.round(x.l.value))),
      h("span", { class: "meter" }, h("i", { style: { width: Math.min(100, x.l.value) + "%" } })),
      h("span", { class: "src" }, when(x.l.day))))));
  const tiles = METRICS.map((m) => ({ m, l: latest(store, m) })).filter((x) => x.l);
  if (tiles.length) out.push(h("h2", {}, "Mes mesures"), h("div", { class: "grid" }, tiles.map(({ m, l }) => {
    const running = m.cumul && l.day === localDay();
    return h("button", { class: "card tile", onclick: () => openMetric(m) },
      h("span", { class: "lab" }, m.label), h("span", { class: "val" }, m.unit && m.fmt !== "hours" ? [fmt({ ...m, unit: "" }, l.value), " ", h("small", {}, m.unit)] : fmt(m, l.value)),
      h("span", { class: "cmp" }, running ? "journée en cours" : l.mean == null ? "" : `moyenne 30 j : ${fmt(m, l.mean)}`),
      spark(store[l.source][m.k], l.day, COLOR[l.source]), h("span", { class: "src" }, `${SOURCES[l.source]} · ${when(l.day)}`));
  })));
  if (!out.length) out.push(welcome());
  return out;
}

function welcome() {
  return h("div", { class: "card" }, h("h2", { style: { marginTop: 0 } }, "Aucune donnée pour l'instant"),
    h("p", { class: "muted" }, "Importe un fichier JSON de Health Auto Export (Apple Watch) ou d'Oura, ou connecte la synchronisation automatique."),
    h("button", { class: "btn", onclick: () => $("file").click() }, "Importer un fichier"),
    h("button", { class: "btn alt", onclick: openSettings }, "Connecter la synchronisation"),
    h("button", { class: "btn alt", onclick: startDemo }, "Voir avec des données d'exemple"));
}

function pointsOf(days, end, n) {
  const p = [];
  for (let i = 0; i < n; i++) { const d = addDays(end, i - n + 1); if (days?.[d] != null) p.push({ i, d, v: days[d] }); }
  return p;
}
const COLOR = { apple: "var(--s1)", oura: "var(--s2)" };
function spark(days, end, color) {
  const pts = pointsOf(days, end, 30), W = 140, H = 34;
  const lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
  const X = (p) => 3 + (p.i / 29) * (W - 6), Y = (p) => (hi === lo ? H / 2 : H - 3 - ((p.v - lo) / (hi - lo)) * (H - 6));
  const last = pts[pts.length - 1];
  return s("svg", { viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true" },
    s("polyline", { points: pts.map((p) => `${X(p)},${Y(p)}`).join(" "), fill: "none", stroke: color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }),
    s("circle", { cx: X(last), cy: Y(last), r: 4, fill: color, stroke: "var(--card)", "stroke-width": 2 }));
}

function openMetric(m, n = 30) {
  const end = localDay();
  const series = ["apple", "oura"].map((k) => ({ k, name: SOURCES[k], color: COLOR[k], pts: pointsOf(store[k][m.k], end, n) })).filter((x) => x.pts.length);
  const by = Object.fromEntries(series.map((x) => [x.k, Object.fromEntries(x.pts.map((p) => [p.d, p.v]))]));
  const days = [...new Set(series.flatMap((x) => x.pts.map((p) => p.d)))].sort().reverse();
  sheet(m.label,
    h("div", { class: "seg" }, [[7, "7 j"], [30, "30 j"], [90, "3 mois"], [365, "1 an"]].map(([d, l]) =>
      h("button", { "aria-pressed": String(d === n), onclick: () => openMetric(m, d) }, l))),
    h("div", { class: "legend" }, series.map((x) => h("span", {}, h("i", { style: { background: x.color } }), x.name))),
    series.length ? chart(m, series, n, end) : h("p", { class: "muted" }, "Pas de donnée sur cette période."),
    series.length > 1 && m.note && h("p", { class: "muted" }, m.note),
    days.length > 0 && h("details", {}, h("summary", {}, "Voir les chiffres"), h("table", {},
      h("tr", {}, h("th", {}, "Jour"), series.map((x) => h("th", {}, x.name))),
      days.map((d) => h("tr", {}, h("td", {}, short(d)), series.map((x) => h("td", {}, by[x.k][d] == null ? "—" : fmt(m, by[x.k][d]))))))));
}

function ticks(lo, hi) {
  const raw = (hi - lo || Math.abs(hi) || 1) / 4, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((x) => x * p).find((x) => x >= raw);
  const t = [];
  for (let i = Math.floor(lo / step); ; i++) { t.push(+(i * step).toFixed(6)); if (i * step >= hi) break; }
  if (t.length < 2) t.push(t[0] + step);
  return t;
}
function chart(m, series, n, end) {
  const W = Math.min(688, innerWidth - 32), H = 220, L = 48, R = 10, T = 12, B = 24;
  const all = series.flatMap((x) => x.pts.map((p) => p.v));
  const tk = ticks(Math.min(...all), Math.max(...all)), lo = tk[0], hi = tk[tk.length - 1];
  const X = (i) => L + (i / (n - 1)) * (W - L - R), Y = (v) => H - B - ((v - lo) / (hi - lo)) * (H - T - B);
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `${m.label}, ${n} derniers jours` });
  for (const t of tk) {
    svg.append(s("line", { x1: L, x2: W - R, y1: Y(t), y2: Y(t), stroke: "var(--grid)" }),
      s("text", { x: L - 8, y: Y(t) + 4, "text-anchor": "end" }, t.toLocaleString("fr-FR")));
  }
  for (const [i, a] of [[0, "start"], [Math.round((n - 1) / 2), "middle"], [n - 1, "end"]])
    svg.append(s("text", { x: X(i), y: H - 4, "text-anchor": a }, short(addDays(end, i - n + 1))));
  for (const x of series) {
    svg.append(s("polyline", { points: x.pts.map((p) => `${X(p.i)},${Y(p.v)}`).join(" "), fill: "none", stroke: x.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    const e = x.pts[x.pts.length - 1];
    svg.append(s("circle", { cx: X(e.i), cy: Y(e.v), r: 4, fill: x.color, stroke: "var(--page)", "stroke-width": 2 }));
  }
  const cross = s("line", { y1: T, y2: H - B, stroke: "var(--ink2)", visibility: "hidden" });
  svg.append(cross);
  const tip = h("div", { class: "tip", hidden: "" });
  const idx = [...new Set(series.flatMap((x) => x.pts.map((p) => p.i)))];
  const box = h("div", { class: "chart" }, svg, tip);
  const move = (ev) => {
    const r = box.getBoundingClientRect(), px = ((ev.clientX - r.left) / r.width) * W;
    const i = idx.reduce((a, b) => (Math.abs(X(b) - px) < Math.abs(X(a) - px) ? b : a));
    cross.setAttribute("x1", X(i)); cross.setAttribute("x2", X(i)); cross.setAttribute("visibility", "visible");
    tip.replaceChildren(h("div", {}, short(addDays(end, i - n + 1))), ...series.flatMap((x) => {
      const p = x.pts.find((q) => q.i === i);
      return p ? [h("div", {}, h("b", {}, fmt(m, p.v)), ` ${x.name}`)] : [];
    }));
    tip.hidden = false;
    tip.style.left = Math.max(0, Math.min(r.width - tip.offsetWidth, (X(i) / W) * r.width + (X(i) > W / 2 ? -tip.offsetWidth - 8 : 8))) + "px";
  };
  box.addEventListener("pointermove", move);
  box.addEventListener("pointerdown", move);
  box.addEventListener("pointerleave", () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); });
  return box;
}

// ---------- calendrier ----------
function shiftMonth(n) {
  const [y, m] = month.split("-").map(Number);
  month = localDay(new Date(y, m - 1 + n, 1, 12)).slice(0, 7);
  picked = month === localDay().slice(0, 7) ? localDay() : month + "-01";
  render();
}
const SHORT = { Musculation: "Muscu", Gymnastique: "Gym", Natation: "Nage", "Randonnée": "Rando", "Yoga & mobilité": "Yoga",
  "Sport collectif": "Équipe", Elliptique: "Ellipt." };
function pill(w) {
  const c = colors[w.type.label];
  return h("span", { class: "pill", style: { background: c, color: inkOn(c) } }, SHORT[w.type.label] || w.type.label);
}
function viewCal() {
  const first = month + "-01", [y, mo] = month.split("-").map(Number);
  const count = new Date(y, mo, 0).getDate(), lead = (new Date(y, mo - 1, 1).getDay() + 6) % 7;
  const byDay = {};
  for (const w of workouts) (byDay[w.day] ||= []).push(w);
  const cells = Array.from({ length: lead }, () => h("span"));
  for (let i = 0; i < count; i++) {
    const d = addDays(first, i), ws = byDay[d] || [];
    cells.push(h("button", { class: "day" + (d === localDay() ? " today" : ""), "aria-pressed": String(d === picked),
      "aria-label": `${date(d, { day: "numeric", month: "long" })}, ${ws.length ? ws.map((w) => w.type.label).join(", ") : "aucune séance"}`,
      onclick: () => { picked = d; render(); } },
      h("span", { class: "n" }, String(i + 1)), ws.slice(0, ws.length > 3 ? 2 : 3).map(pill), ws.length > 3 && h("span", { class: "more" }, `+${ws.length - 2}`)));
  }
  const inMonth = workouts.filter((w) => w.day.startsWith(month));
  const tot = {};
  for (const w of inMonth) { const t = (tot[w.type.label] ||= { icon: w.type.icon, n: 0, min: 0 }); t.n++; t.min += w.min; }
  const sessions = byDay[picked] || [];
  return [
    h("div", { class: "month" }, h("button", { class: "round", "aria-label": "Mois précédent", onclick: () => shiftMonth(-1) }, "‹"),
      h("b", {}, date(first, { month: "long", year: "numeric" })),
      h("button", { class: "round", "aria-label": "Mois suivant", onclick: () => shiftMonth(1) }, "›")),
    h("div", { class: "cal" }, ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"].map((x) => h("span", { class: "dow" }, x)), cells),
    h("h2", {}, date(picked, { weekday: "long", day: "numeric", month: "long" }).replace(/^./, (c) => c.toUpperCase())),
    sessions.length ? sessions.map((w) => h("div", { class: "card sess" }, h("i", { style: { background: colors[w.type.label] } }),
      h("div", {}, h("b", {}, `${w.type.icon} ${w.type.label}`),
        h("div", {}, [w.time, hm(w.min), w.km ? `${w.km.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} km` : null].filter(Boolean).join(" · ")),
        h("div", { class: "muted" }, [w.kcal ? `${Math.round(w.kcal)} kcal` : null, w.hr ? `${Math.round(w.hr)} bpm en moyenne` : null, w.sources.map((x) => SOURCES[x]).join(" + ")].filter(Boolean).join(" · ")))))
      : h("p", { class: "muted" }, "Aucune séance ce jour-là."),
    inMonth.length > 0 && h("h2", {}, `Ce mois-ci : ${inMonth.length} séance${inMonth.length > 1 ? "s" : ""}, ${hm(inMonth.reduce((a, w) => a + w.min, 0))}`),
    inMonth.length > 0 && h("div", { class: "card types" }, Object.entries(tot).sort((a, b) => b[1].n - a[1].n).map(([l, t]) =>
      h("div", { class: "type" }, h("input", { type: "color", value: colors[l], "aria-label": `Couleur de ${l}`, onchange: (e) => setColor(l, e.target.value) }),
        h("span", {}, `${t.icon} ${l}`), h("span", { class: "muted" }, `${t.n} × · ${hm(t.min)}`))),
      h("p", { class: "muted", style: { margin: "6px 0 0" } }, "Touche une couleur pour la changer.")),
    !workouts.length && welcome(),
  ].flat().filter(Boolean);
}
function setColor(label, c) {
  const clash = Object.keys(colors).find((l) => l !== label && colors[l].toLowerCase() === c.toLowerCase());
  if (clash) alert(`Cette couleur est déjà celle de « ${clash} ».`);
  else { colors[label] = c; if (!demo) write("colors", colors); }
  render();
}

// ---------- réglages, synchronisation ----------
function sheet(title, ...body) {
  $("sheetBody").replaceChildren(h("div", { class: "sheethead" }, h("h2", {}, title), h("button", { class: "round", "aria-label": "Fermer", onclick: () => $("sheet").close() }, "✕")), ...body.filter(Boolean));
  if (!$("sheet").open) $("sheet").showModal();
}
async function api(path, method = "GET") {
  const r = await fetch(path, { method, headers: { authorization: `Bearer ${token}` } });
  if (r.status === 401) throw new Error("code d'accès refusé");
  const j = await r.json().catch(() => { throw new Error("serveur de synchronisation introuvable à cette adresse"); });
  if (!r.ok) throw new Error(j.error || `erreur ${r.status}`);
  return j;
}
async function sync() {
  const d = await api("/api/data");
  if (demo) stopDemo();
  mergeInto(store, parseApple(d.apple));
  mergeInto(store, parseOura(d.oura));
  meta = { at: Date.now(), oura: d.ouraConnected, ouraErrors: d.ouraStatus?.errors || [] };
  write("meta", meta);
  save();
}
function save() {
  if (!write("store", store)) alert("Mémoire de l'appareil pleine : les données n'ont pas pu être enregistrées.");
  refresh();
}
function openSettings(note = "", err = false) {
  if (typeof note !== "string") note = "";
  const msg = h("p", { class: "msg" + (err ? " err" : ""), role: "status" }, note);
  const input = h("input", { type: "password", value: token, autocomplete: "current-password" });
  const run = async (f) => { msg.className = "msg"; msg.textContent = "En cours…"; try { await f(); } catch (e) { msg.className = "msg err"; msg.textContent = `Échec : ${e.message}`; } };
  sheet("Réglages",
    h("label", {}, "Code d'accès (APP_TOKEN)", input),
    h("button", { class: "btn", onclick: () => run(async () => { token = input.value.trim(); write("token", token); await sync(); openSettings("Synchronisé."); }) }, "Synchroniser"),
    h("button", { class: "btn alt", onclick: () => run(async () => { token = input.value.trim(); write("token", token); location.href = (await api("/api/oura/connect", "POST")).url; }) }, meta.oura ? "Reconnecter Oura" : "Connecter Oura"),
    msg,
    meta.at && h("p", { class: "muted" }, `Dernière synchro : ${new Date(meta.at).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" })}. Oura ${meta.oura ? "connecté" : "non connecté"}.${meta.ouraErrors?.length ? ` Données Oura en erreur : ${meta.ouraErrors.join(", ")}.` : ""}`),
    h("h2", {}, "Import manuel"), h("p", { class: "muted" }, "Fichier JSON de Health Auto Export, ou oura_brut_….json."),
    h("button", { class: "btn alt", onclick: () => $("file").click() }, "Importer un fichier"),
    h("h2", {}, "Cet appareil"),
    h("button", { class: "btn alt", onclick: () => { if (confirm("Effacer les données et le code enregistrés sur cet appareil ?")) { localStorage.clear(); location.reload(); } } }, "Effacer les données de cet appareil"));
}
$("file").addEventListener("change", async (e) => {
  const files = [...e.target.files], add = emptyStore(), bad = [];
  e.target.value = "";
  for (const f of files) try { mergeInto(add, parseFile(JSON.parse(await f.text()))); } catch (x) { bad.push(`${f.name} : ${x instanceof SyntaxError ? "ce n'est pas du JSON" : x.message}`); }
  const n = Object.keys(add.workouts).length;
  const d = new Set([add.apple, add.oura].flatMap((x) => Object.values(x).flatMap(Object.keys))).size;
  if (n || d) { if (demo) stopDemo(); mergeInto(store, add); save(); }
  openSettings(bad.length ? `Non importé — ${bad.join(" ; ")}` : `Importé : ${d} jour(s) de mesures, ${n} séance(s).`, bad.length > 0);
});

// ---------- exemple (jamais enregistré) ----------
let real;
function startDemo() {
  real = { store, colors }; demo = true; store = emptyStore(); colors = {};
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const put = (src, k, d, v) => ((store[src][k] ||= {})[d] = v);
  const kinds = [["Traditional Strength Training", 65], ["Outdoor Run", 42], ["Gymnastics", 90], ["Outdoor Cycling", 75], ["Yoga", 35], ["Pool Swim", 45], ["Outdoor Walk", 50]];
  const today = localDay();
  for (let i = 0; i < 120; i++) {
    const d = addDays(today, -i), w = Math.sin(i / 9);
    for (const src of ["apple", "oura"]) {
      const o = src === "oura" ? 1 : 0;
      put(src, "sleep", d, 7.3 + w * 0.5 + rnd() - o * 0.2); put(src, "hrv", d, 58 + w * 8 + rnd() * 10 + o * 9);
      put(src, "rhr", d, 54 - w * 2 + rnd() * 3 - o * 5); put(src, "steps", d, Math.round(7000 + rnd() * 6000)); put(src, "energy", d, 450 + rnd() * 400);
    }
    put("oura", "spo2", d, 96 + rnd() * 2); put("oura", "resp", d, 14 + rnd()); put("oura", "temp", d, rnd() * 0.6 - 0.3);
    put("oura", "readiness", d, Math.round(74 + w * 8 + rnd() * 8)); put("oura", "sleepScore", d, Math.round(72 + w * 8 + rnd() * 12)); put("oura", "activityScore", d, Math.round(75 + rnd() * 18));
    if (i % 7 === 0) { put("apple", "weight", d, 72 + rnd()); put("apple", "vo2", d, 49 + rnd() * 2); }
    for (let j = 0; j < (rnd() < 0.28 ? 0 : rnd() < 0.2 ? 2 : 1); j++) {
      const [name, base] = kinds[Math.floor(rnd() ** 1.4 * kinds.length)], min = base * (0.8 + rnd() * 0.4), hr = 8 + j * 9;
      const start = Date.parse(`${d}T${String(hr).padStart(2, "0")}:15:00`), id = `${d}-${j}`;
      store.workouts[id] = { id, source: "apple", name, day: d, time: `${String(hr).padStart(2, "0")}:15`, start, end: start + min * 6e4, min, kcal: min * 8, km: /Run/.test(name) ? min / 5.4 : /Cycl/.test(name) ? min / 2.4 : null, hr: 118 + rnd() * 35 };
    }
  }
  refresh();
}
function stopDemo() { demo = false; ({ store, colors } = real); refresh(); }

// ---------- rendu ----------
function refresh() {
  workouts = mergeWorkouts(store.workouts);
  const n = {};
  for (const w of workouts) n[w.type.label] = (n[w.type.label] || 0) + 1;
  colors = assignColors(Object.keys(n).sort((a, b) => n[b] - n[a]), colors);
  if (!demo) write("colors", colors);
  render();
}
function render() {
  $("title").textContent = tab === "health" ? "Santé" : "Calendrier";
  $("banner").hidden = !demo;
  $("banner").replaceChildren(h("div", {}, h("span", {}, "Données d'exemple, inventées."), h("button", { class: "link", onclick: stopDemo }, "Quitter l'exemple")));
  for (const b of document.querySelectorAll("nav button")) b.toggleAttribute("aria-current", b.dataset.tab === tab);
  $("view").replaceChildren(...(tab === "health" ? viewHealth() : viewCal()));
}
for (const b of document.querySelectorAll("nav button")) b.addEventListener("click", () => { tab = b.dataset.tab; render(); scrollTo(0, 0); });
$("gear").addEventListener("click", () => openSettings());
$("sheet").addEventListener("click", (e) => { if (e.target === $("sheet")) $("sheet").close(); });

refresh();
const back = new URLSearchParams(location.search).get("oura");
if (back) { history.replaceState(null, "", location.pathname); openSettings(back === "ok" ? "Oura est connecté." : "La connexion à Oura a échoué, réessaie.", back !== "ok"); }
const auto = () => token && !demo && sync().catch((e) => {
  $("banner").hidden = false;
  $("banner").replaceChildren(h("div", {}, h("span", {}, `Synchronisation impossible : ${e.message}.`), h("button", { class: "link", onclick: () => openSettings() }, "Réglages")));
});
auto();
document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - (meta.at || 0) > 5 * 60000) auto(); });
