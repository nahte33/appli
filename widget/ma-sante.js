// Widget « Ma santé » pour l'app Scriptable (iPhone).
// Lance-le une fois dans Scriptable pour saisir l'adresse et le code ; ils restent dans le trousseau de l'iPhone.
const K_URL = "ma-sante-url", K_CODE = "ma-sante-code";
const INK = Color.dynamic(new Color("#191919"), new Color("#efefef"));
const INK2 = Color.dynamic(new Color("#666666"), new Color("#9c9c9c"));
const BG = Color.dynamic(new Color("#ffffff"), new Color("#191919"));
const cache = FileManager.local().joinPath(FileManager.local().documentsDirectory(), "ma-sante-widget.json");

const pad = (n) => String(n).padStart(2, "0");
const now = new Date();
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const hm = (min) => { min = Math.round(min); return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${pad(min % 60)}`; };

async function setup() {
  const a = new Alert();
  a.title = "Ma santé";
  a.message = "Adresse de l'app et code d'accès (APP_TOKEN).";
  a.addTextField("https://appli.….workers.dev", Keychain.contains(K_URL) ? Keychain.get(K_URL) : "");
  a.addSecureTextField("Code d'accès", Keychain.contains(K_CODE) ? Keychain.get(K_CODE) : "");
  a.addAction("Enregistrer");
  a.addCancelAction("Annuler");
  if ((await a.presentAlert()) === -1) return;
  const url = (a.textFieldValue(0).trim().match(/^https:\/\/[^\/\s]+/) || [])[0];
  if (!url) throw new Error("L'adresse doit commencer par https://");
  Keychain.set(K_URL, url);
  Keychain.set(K_CODE, a.textFieldValue(1).trim());
}

async function load() {
  const fm = FileManager.local();
  if (!Keychain.contains(K_URL) || !Keychain.contains(K_CODE)) return { error: "Ouvre Scriptable et lance ce script une fois." };
  try {
    const r = new Request(`${Keychain.get(K_URL)}/api/widget?day=${today}`);
    r.headers = { Authorization: `Bearer ${Keychain.get(K_CODE)}` };
    r.timeoutInterval = 15;
    const data = await r.loadJSON();
    if (r.response.statusCode === 401) return { error: "Code d'accès refusé." };
    if (r.response.statusCode !== 200) throw new Error("serveur");
    fm.writeString(cache, JSON.stringify({ day: today, data }));
    return { data };
  } catch (e) { // hors ligne : dernières données connues
    if (!fm.fileExists(cache)) return { error: "Serveur injoignable." };
    const old = JSON.parse(fm.readString(cache));
    if (old.day !== today) old.data.week = null; // la semaine a pu changer
    return { data: old.data };
  }
}

function text(box, s, size, color = INK, bold = false) {
  const t = box.addText(s);
  t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.7;
  return t;
}
function row(box, label, value) {
  const s = box.addStack();
  s.centerAlignContent();
  text(s, label, 13, INK2);
  s.addSpacer();
  text(s, value, 15, INK, true);
  box.addSpacer(3);
}
const val = (x, f) => (x ? f(x.value) : "—");

function oura(box, d) {
  const day = d.readiness?.day;
  text(box, !day || day === today ? "Récupération" : `Récup. du ${day.slice(8)}/${day.slice(5, 7)}`, 13, INK2);
  text(box, val(d.readiness, (v) => String(Math.round(v))), 34, INK, true);
  box.addSpacer();
  row(box, "Sommeil", val(d.sleep, (v) => hm(v * 60)));
  row(box, "VFC", val(d.hrv, (v) => `${Math.round(v)} ms`));
  row(box, "FC repos", val(d.rhr, (v) => `${Math.round(v)}`));
}
function week(box, d) {
  const w = d.week || [];
  text(box, "Cette semaine", 13, INK2);
  text(box, d.week ? hm(w.reduce((a, t) => a + t.min, 0)) : "—", 22, INK, true);
  box.addSpacer();
  const shown = w.length > 4 ? w.slice(0, 3) : w;
  for (const t of shown) {
    const s = box.addStack();
    s.centerAlignContent();
    const dot = s.addStack();
    dot.size = new Size(10, 10);
    dot.cornerRadius = 3;
    dot.backgroundColor = new Color(t.color);
    s.addSpacer(6);
    text(s, t.label, 13);
    s.addSpacer();
    text(s, hm(t.min), 13, INK, true);
    box.addSpacer(3);
  }
  if (w.length > shown.length) text(box, `+ ${w.length - shown.length} autres`, 12, INK2);
}

function build({ data, error }, family) {
  const w = new ListWidget();
  w.backgroundColor = BG;
  w.setPadding(14, 14, 12, 14);
  w.refreshAfterDate = new Date(Date.now() + 30 * 60000);
  if (Keychain.contains(K_URL)) w.url = Keychain.get(K_URL);
  if (error) {
    const t = text(w, error, 14);
    t.lineLimit = 4;
    return w;
  }
  if (family === "small") { oura(w, data); return w; }
  const cols = w.addStack();
  const left = cols.addStack();
  left.layoutVertically();
  left.size = new Size(130, 0);
  oura(left, data);
  cols.addSpacer(20);
  const right = cols.addStack();
  right.layoutVertically();
  week(right, data);
  return w;
}

if (config.runsInWidget) {
  Script.setWidget(build(await load(), config.widgetFamily));
} else {
  await setup();
  await build(await load(), "medium").presentMedium();
}
Script.complete();
