// Serveur unique : héberge l'app (dossier public/), reçoit les séances Apple Watch, interroge Oura.
//   POST /api/apple          ← Health Auto Export       (Authorization: Bearer HAE_TOKEN)
//   GET  /api/data           → l'app                    (Authorization: Bearer APP_TOKEN)
//   GET  /api/widget?day=…   → résumé pour le widget    (idem)
//   POST /api/oura/connect   → adresse d'autorisation   (idem)
//   GET  /api/oura/callback  ← retour d'Oura
//   cron                     → récupère Oura toutes les heures

import { mergeInto, parseApple, parseOura, summary } from "../public/core.js";
import files from "./files.gen.js"; // créé par build.js

const OURA_AUTH = "https://cloud.ouraring.com/oauth/authorize";
const OURA_TOKEN = "https://api.ouraring.com/oauth/token";
const OURA_API = "https://api.ouraring.com/v2/usercollection";

const json = (o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const bearer = (req, secret) => !!secret && req.headers.get("authorization") === `Bearer ${secret}`;
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] != null).map((k) => [k, o[k]]));

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const route = `${req.method} ${url.pathname}`;
    try {
      if (route === "POST /api/apple") {
        if (!bearer(req, env.HAE_TOKEN)) return json({ error: "unauthorized" }, 401);
        let body;
        try { body = await req.json(); } catch { return json({ error: "invalid json" }, 400); }
        return json(await saveApple(env, body?.data ?? body ?? {}));
      }
      if (route === "GET /api/oura/callback") return await ouraCallback(url, env);
      if (!url.pathname.startsWith("/api/")) return page(req, url.pathname);
      if (!bearer(req, env.APP_TOKEN)) return json({ error: "unauthorized" }, 401);
      if (route === "GET /api/data") {
        const [workouts, oura, tokens, status] = await Promise.all(
          ["apple:workouts", "oura:data", "oura:tokens", "oura:status"].map((k) => env.HEALTH.get(k, "json")));
        return json({
          apple: { workouts: Object.values(workouts || {}) },
          oura: Object.fromEntries(Object.entries(oura || {}).map(([k, v]) => [k, Object.values(v)])),
          ouraConnected: !!tokens, ouraStatus: status,
        });
      }
      if (route === "GET /api/widget") {
        const day = url.searchParams.get("day");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day || "")) return json({ error: "day manquant" }, 400);
        const [workouts, oura] = await Promise.all(["apple:workouts", "oura:data"].map((k) => env.HEALTH.get(k, "json")));
        const lists = Object.fromEntries(Object.entries(oura || {}).map(([k, v]) => [k, Object.values(v)]));
        return json(summary(mergeInto(parseApple({ workouts: Object.values(workouts || {}) }), parseOura(lists)), day));
      }
      if (route === "POST /api/oura/connect") {
        if (!env.OURA_CLIENT_ID || !env.OURA_CLIENT_SECRET) return json({ error: "OURA_CLIENT_ID / OURA_CLIENT_SECRET manquants" }, 500);
        const exp = String(Date.now() + 10 * 60000);
        const q = new URLSearchParams({
          response_type: "code", client_id: env.OURA_CLIENT_ID, redirect_uri: `${url.origin}/api/oura/callback`,
          scope: "daily spo2", state: `${exp}.${await sign(env, exp)}`,
        });
        return json({ url: `${OURA_AUTH}?${q}` });
      }
      return json({ error: "not found" }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: "erreur serveur" }, 500);
    }
  },
  async scheduled(_event, env) {
    await syncOura(env, 14);
  },
};

function page(req, path) {
  const f = Object.hasOwn(files, path) ? files[path] : path === "/" ? files["/index.html"] : null;
  if (!f || (req.method !== "GET" && req.method !== "HEAD")) return new Response("Introuvable", { status: 404 });
  const headers = { "content-type": f.type, etag: f.etag, "cache-control": "no-cache", "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer", "content-security-policy": "default-src 'self'; frame-ancestors 'none'" };
  if (req.headers.get("if-none-match") === f.etag) return new Response(null, { status: 304, headers });
  return new Response(req.method === "HEAD" ? null : Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0)), { headers });
}

// ---------- Apple ----------
// Seuls les entraînements sont gardés, sans tracé GPS ni fréquence cardiaque détaillée.
async function saveApple(env, d) {
  const out = { ok: true, workouts: 0 };
  if (d.workouts?.length) {
    const store = (await env.HEALTH.get("apple:workouts", "json")) || {};
    for (const w of d.workouts) {
      if (!w.start) continue;
      store[w.id || `${w.name}|${w.start}`] =
        pick(w, ["id", "name", "start", "end", "duration", "distance"]);
      const slim = store[w.id || `${w.name}|${w.start}`];
      const e = w.activeEnergyBurned ?? w.activeEnergy;
      if (e && !Array.isArray(e)) slim.activeEnergyBurned = e;
      out.workouts++;
    }
    await env.HEALTH.put("apple:workouts", JSON.stringify(store));
  }
  return out;
}

// ---------- Oura ----------
async function sign(env, text) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.APP_TOKEN), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("oura-state:" + text)));
  return [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function ouraCallback(url, env) {
  const back = (r) => Response.redirect(`${url.origin}/?oura=${r}`, 302);
  const [exp, mac] = (url.searchParams.get("state") || "").split(".");
  const code = url.searchParams.get("code");
  if (!env.APP_TOKEN || !code || !(Number(exp) > Date.now()) || mac !== (await sign(env, exp))) return back("erreur");
  const r = await ouraToken(env, { grant_type: "authorization_code", code, redirect_uri: `${url.origin}/api/oura/callback` });
  if (!r.ok) return back("erreur");
  await syncOura(env, 365);
  return back("ok");
}

async function ouraToken(env, params) {
  const res = await fetch(OURA_TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...params, client_id: env.OURA_CLIENT_ID, client_secret: env.OURA_CLIENT_SECRET }),
  });
  if (!res.ok) return { ok: false, status: res.status };
  const t = await res.json();
  const tokens = { access: t.access_token, refresh: t.refresh_token, exp: Date.now() + (t.expires_in || 86400) * 1000 };
  // Le jeton de rafraîchissement ne sert qu'une fois : on enregistre tout de suite le nouveau.
  await env.HEALTH.put("oura:tokens", JSON.stringify(tokens));
  return { ok: true, tokens };
}

const OURA_FIELDS = {
  daily_sleep: ["day", "score"],
  daily_readiness: ["day", "score", "temperature_deviation"],
  daily_activity: ["day", "score", "steps", "active_calories"],
  daily_spo2: ["day", "spo2_percentage"],
  sleep: ["day", "type", "total_sleep_duration", "average_hrv", "lowest_heart_rate", "average_breath"],
};

export async function syncOura(env, days) {
  let tokens = await env.HEALTH.get("oura:tokens", "json");
  if (!tokens) return;
  const errors = [];
  if (Date.now() > tokens.exp - 5 * 60000) {
    const r = await ouraToken(env, { grant_type: "refresh_token", refresh_token: tokens.refresh });
    if (!r.ok) {
      if (r.status === 400 || r.status === 401) await env.HEALTH.delete("oura:tokens"); // accès révoqué : à reconnecter
      await env.HEALTH.put("oura:status", JSON.stringify({ at: Date.now(), errors: [`connexion ${r.status}`] }));
      return;
    }
    tokens = r.tokens;
  }
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const store = (await env.HEALTH.get("oura:data", "json")) || {};
  for (const [ep, fields] of Object.entries(OURA_FIELDS)) {
    let next = null;
    do {
      const q = new URLSearchParams({ start_date: day(-days), end_date: day(1) });
      if (next) q.set("next_token", next);
      const res = await fetch(`${OURA_API}/${ep}?${q}`, { headers: { authorization: `Bearer ${tokens.access}` } });
      if (!res.ok) { errors.push(`${ep} ${res.status}`); break; }
      const body = await res.json();
      for (const x of body.data || []) (store[ep] ||= {})[x.id || x.day] = pick(x, fields);
      next = body.next_token;
    } while (next);
  }
  await env.HEALTH.put("oura:data", JSON.stringify(store));
  await env.HEALTH.put("oura:status", JSON.stringify({ at: Date.now(), errors }));
}
