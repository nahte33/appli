// Exécute le widget avec de fausses API Scriptable : vérifie le texte produit, pas la mise en page.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../widget/ma-sante.js", import.meta.url), "utf8");
const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

async function run({ family, status = 200, body, offline, files = {}, keys = { "ma-sante-url": "https://x.test", "ma-sante-code": "c" } }) {
  const texts = [];
  let shown = null, asked = null;
  class Box { addText(s) { assert.equal(typeof s, "string"); texts.push(s); return {}; } addStack() { return new Box(); } addSpacer() {} layoutVertically() {} centerAlignContent() {} setPadding() {} }
  const g = {
    Color: Object.assign(class { constructor(h) { assert.match(h, /^#[0-9a-f]{6}$/i); } }, { dynamic: (a) => a }),
    Font: { boldSystemFont() {}, systemFont() {} }, Size: class {}, ListWidget: Box, Alert: class {},
    FileManager: { local: () => ({ joinPath: (a, b) => b, documentsDirectory: () => "", writeString: (p, s) => (files[p] = s), readString: (p) => files[p], fileExists: (p) => p in files }) },
    Keychain: { contains: (k) => k in keys, get: (k) => keys[k], set() {} },
    Request: class { constructor(u) { asked = u; } async loadJSON() { if (offline) throw new Error("x"); this.response = { statusCode: status }; return body; } },
    config: { runsInWidget: true, widgetFamily: family }, Script: { setWidget: (w) => (shown = w), complete() {} },
  };
  await new (Object.getPrototypeOf(async function () {}).constructor)(...Object.keys(g), src)(...Object.values(g));
  assert.ok(shown);
  return { texts, asked, files };
}
const body = { readiness: { day: today, value: 82 }, sleep: { day: today, value: 7.5 }, hrv: null, rhr: { day: today, value: 48 }, week: ["A", "B", "C", "D", "E"].map((label) => ({ label, min: 90, color: "#257de0" })) };

test("widget moyen", async () => {
  const { texts, asked } = await run({ family: "medium", body });
  assert.equal(asked, `https://x.test/api/widget?day=${today}`);
  for (const s of ["82", "7 h 30", "—", "48", "7 h 30", "1 h 30", "+ 2 autres"]) assert.ok(texts.includes(s), s);
});
test("widget petit : Oura seulement", async () => assert.ok(!(await run({ family: "small", body })).texts.includes("Cette semaine")));
test("widget : code refusé, pas configuré, hors ligne", async () => {
  assert.deepEqual((await run({ family: "small", status: 401, body: {} })).texts, ["Code d'accès refusé."]);
  assert.match((await run({ family: "small", keys: {} })).texts[0], /Ouvre Scriptable/);
  assert.deepEqual((await run({ family: "small", offline: true })).texts, ["Serveur injoignable."]);
  const { files } = await run({ family: "medium", body });
  assert.ok((await run({ family: "medium", offline: true, files })).texts.includes("82"));
});
