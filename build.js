// Intègre le dossier public/ dans le serveur (src/files.gen.js), pour un déploiement en un seul fichier.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
const TYPES = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", json: "application/json", png: "image/png" };
const dir = new URL("./public/", import.meta.url);
const files = {};
for (const name of readdirSync(dir).sort()) {
  const buf = readFileSync(new URL(name, dir));
  files["/" + name] = { type: TYPES[name.split(".").pop()], etag: `"${createHash("sha256").update(buf).digest("hex").slice(0, 16)}"`, base64: buf.toString("base64") };
}
writeFileSync(new URL("./src/files.gen.js", import.meta.url), `export default ${JSON.stringify(files)};\n`);
