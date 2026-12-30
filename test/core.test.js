import test from "node:test";
import assert from "node:assert/strict";
import { parseApple, parseOura, parseFile, listWorkouts, weekTotals, assignColors, typeOf, toMs } from "../public/core.js";
import worker, { syncOura } from "../src/worker.js";

const aw = (name, start, end, extra = {}) => ({ name, start: `2026-10-04 ${start}:00 +0200`, end: `2026-10-04 ${end}:00 +0200`, ...extra });

test("les deux formats de date donnent le même instant", () => {
  assert.equal(toMs("2026-10-04 18:00:00 +0200"), toMs("2026-10-04T18:00:00.000+02:00"));
});
test("Apple : seuls les entraînements sont lus, énergie en kcal", () => {
  const st = parseApple({ data: { metrics: [{ name: "step_count", data: [{ date: "2026-10-04", qty: 1 }] }],
    workouts: [aw("Yoga", "18:00", "19:00", { duration: 3000, activeEnergyBurned: { qty: 418.4, units: "kJ" } })] } });
  assert.deepEqual(st.oura, {});
  const [w] = Object.values(st.workouts);
  assert.equal(w.min, 50); assert.equal(Math.round(w.kcal), 100); assert.equal(w.time, "18:00");
});
test("Oura : nuit principale, sans la sieste", () => {
  const { oura } = parseOura({ sleep: [
    { day: "2026-10-04", type: "long_sleep", total_sleep_duration: 25200, average_hrv: 70, lowest_heart_rate: 45 },
    { day: "2026-10-04", type: "late_nap", total_sleep_duration: 3600, average_hrv: 30 }] });
  assert.equal(oura.sleep["2026-10-04"], 7);
  assert.equal(oura.hrv["2026-10-04"], 70);
});
test("Oura : ses entraînements sont ignorés", () => {
  assert.deepEqual(parseOura({ daily_sleep: [], workout: [{ id: "1", activity: "running", start_datetime: "2026-10-04T18:00:00+02:00", end_datetime: "2026-10-04T19:00:00+02:00" }] }).workouts, {});
});
test("doublon du même type retiré, séances différentes gardées", () => {
  const l = listWorkouts(parseApple({ workouts: [aw("Outdoor Run", "18:00", "18:30"), aw("Running", "18:01", "18:29"), aw("Yoga", "18:30", "19:00")] }).workouts);
  assert.deepEqual(l.map((w) => w.type.label), ["Course", "Yoga & mobilité"]);
});
test("heures par activité, du lundi au dimanche", () => {
  const on = (d, name, min) => ({ name, start: `${d} 10:00:00 +0200`, duration: min * 60 });
  const l = listWorkouts(parseApple({ workouts: [on("2026-09-27", "Yoga", 99), on("2026-09-28", "Yoga", 30), on("2026-10-01", "Running", 60), on("2026-10-04", "Yoga", 45), on("2026-10-05", "Yoga", 99)] }).workouts);
  for (const d of ["2026-09-28", "2026-10-04"])
    assert.deepEqual(weekTotals(l, d).map((t) => [t.label, t.n, t.min]), [["Yoga & mobilité", 2, 75], ["Course", 1, 60]]);
});
test("types en français et en anglais", () => {
  for (const [n, t] of [["Traditional Strength Training", "Musculation"], ["Musculation", "Musculation"], ["Course en extérieur", "Course"], ["Indoor Run", "Course"], ["Marche en extérieur", "Marche"], ["High Intensity Interval Training", "HIIT"], ["Rowing", "Rameur"], ["Cross Training", "HIIT"], ["surfing", "Surfing"]])
    assert.equal(typeOf(n).label, t);
});
test("couleurs toutes différentes et stables", () => {
  const labels = Array.from({ length: 40 }, (_, i) => "t" + i);
  const a = assignColors(labels.slice(0, 5)), b = assignColors(labels.reverse(), a);
  assert.equal(new Set(Object.values(b)).size, 40);
  for (const k in a) assert.equal(a[k], b[k]);
});
test("fichier inconnu refusé", () => assert.throws(() => parseFile({ a: 1 })));

// ---------- serveur ----------
function env() {
  const kv = new Map();
  return { kv, APP_TOKEN: "app", HAE_TOKEN: "hae", OURA_CLIENT_ID: "id", OURA_CLIENT_SECRET: "sec", HEALTH: {
    get: async (k, t) => { const v = kv.get(k) ?? null; return v && t === "json" ? JSON.parse(v) : v; },
    put: async (k, v) => void kv.set(k, v), delete: async (k) => void kv.delete(k) } };
}
const call = (e, method, path, tok, body) => worker.fetch(new Request("https://x.test" + path, { method, headers: tok ? { authorization: "Bearer " + tok } : {}, body: body && JSON.stringify(body) }), e);

test("serveur : jetons séparés, et refus si aucun secret n'est défini", async () => {
  const e = env();
  assert.equal((await call(e, "GET", "/api/data")).status, 401);
  assert.equal((await call(e, "GET", "/api/data", "hae")).status, 401);
  assert.equal((await call(e, "POST", "/api/apple", "app", {})).status, 401);
  delete e.APP_TOKEN;
  assert.equal((await call(e, "GET", "/api/data", "undefined")).status, 401);
});
test("serveur : sert les fichiers de l'app", async () => {
  const e = env();
  const r = await call(e, "GET", "/");
  assert.match(r.headers.get("content-type"), /text\/html/);
  assert.match(await r.text(), /<title>Ma santé/);
  assert.match((await call(e, "GET", "/app.js")).headers.get("content-type"), /javascript/);
  for (const p of ["/nope", "/constructor", "/worker.js"]) assert.equal((await call(e, "GET", p)).status, 404);
});
test("serveur : séance renvoyée non doublée, ni GPS ni mesures gardés", async () => {
  const e = env(), send = () => call(e, "POST", "/api/apple", "hae", { data: { metrics: [{ name: "step_count", data: [{ date: "2026-10-04", qty: 1 }] }], workouts: [aw("Outdoor Run", "18:00", "18:30", { id: "a", route: [{ lat: 1 }] })] } });
  await send(); await send();
  const d = await (await call(e, "GET", "/api/data", "app")).json();
  assert.deepEqual(Object.keys(d.apple), ["workouts"]);
  assert.equal(d.apple.workouts.length, 1);
  assert.ok(!("route" in d.apple.workouts[0]));
  assert.deepEqual([...e.kv.keys()], ["apple:workouts"]);
});
test("serveur : résumé du widget, protégé", async () => {
  const e = env();
  assert.equal((await call(e, "GET", "/api/widget?day=2026-10-04")).status, 401);
  assert.equal((await call(e, "GET", "/api/widget", "app")).status, 400);
  assert.deepEqual((await (await call(e, "GET", "/api/widget?day=2026-10-04", "app")).json()).week, []);
  await call(e, "POST", "/api/apple", "hae", { data: { workouts: [aw("Outdoor Run", "18:00", "18:30")] } });
  e.kv.set("oura:data", JSON.stringify({ daily_readiness: { x: { day: "2026-10-04", score: 82 } } }));
  const s = await (await call(e, "GET", "/api/widget?day=2026-10-04", "app")).json();
  assert.equal(s.readiness.value, 82); assert.equal(s.sleep, null);
  assert.deepEqual(s.week, [{ label: "Course", icon: "🏃", min: 30, color: assignColors(["Course"]).Course }]);
});
test("serveur : connexion Oura, état signé, renouvellement du jeton", async (t) => {
  const e = env(), asked = [];
  let refresh = 200;
  t.mock.method(globalThis, "fetch", async (u, o) => {
    u = String(u);
    if (u.endsWith("/oauth/token")) { const g = o.body.get("grant_type"); asked.push(g); return refresh !== 200 && g === "refresh_token" ? new Response("{}", { status: refresh }) : Response.json({ access_token: "A", refresh_token: "R" + asked.length, expires_in: 60 }); }
    if (u.includes("/daily_spo2")) return new Response("", { status: 403 });
    if (u.includes("/daily_readiness")) return Response.json({ data: [{ id: "1", day: u.includes("next_token") ? "2026-10-05" : "2026-10-04", score: 80 }].map((x) => ({ ...x, id: x.day })), next_token: u.includes("next_token") ? null : "n" });
    return Response.json({ data: [] });
  });
  const { url } = await (await call(e, "POST", "/api/oura/connect", "app")).json();
  const state = new URL(url).searchParams.get("state");
  assert.match((await call(e, "GET", "/api/oura/callback?code=c&state=9999999999999.abc")).headers.get("location"), /erreur/);
  assert.equal(asked.length, 0);
  assert.match((await call(e, "GET", `/api/oura/callback?code=c&state=${state}`)).headers.get("location"), /oura=ok/);
  const d = await (await call(e, "GET", "/api/data", "app")).json();
  assert.equal(d.ouraConnected, true);
  assert.equal(d.oura.daily_readiness.length, 2);
  assert.deepEqual(d.ouraStatus.errors, ["daily_spo2 403"]);
  assert.ok(asked.includes("refresh_token"));
  refresh = 500; await syncOura(e, 14); assert.ok(e.kv.has("oura:tokens"));
  refresh = 400; await syncOura(e, 14); assert.ok(!e.kv.has("oura:tokens"));
});
