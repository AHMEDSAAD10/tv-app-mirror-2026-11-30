// Fetch the exact old-build Monaco chunks from the Internet Archive and place
// them into the mirror's static bundle store under their original filenames.
// Snapshot 20261017072241 matches the mirror's captured build (runtime d460c515...).
import fs from "node:fs";
import path from "node:path";

const GAME = "20261017072241";
const dest = process.argv[2] || "C:/Users/Trading/Documents/Default Project/_captures/tv-app-mirror-dataonly/static.tradingview.com/static/bundles";
const files = [
  ["monaco.language.services.85159bcbe10655db71b1.js", ["191122"]],
  ["monaco.language.client.509f4cfe684eef2574a6.js", ["920850"]],
  ["monaco.model.service.8267a15951410778beda.js", ["116149"]],
  ["monaco.keybinding.service.dad8b7f14d9227c12fee.js", ["261854"]],
  ["monaco.vscode.language.client.3a846eb58b3f0fe700ce.js", ["940647"]],
  ["monaco.configuration.service.aa687eeea6a5dabb26bc.js", ["704101"]],
];

for (const [name, markers] of files) {
  const url = `https://web.archive.org/web/${GAME}id_/https://static.tradingview.com/static/bundles/${name}`;
  const r = await fetch(url, { redirect: "follow" });
  if (!r.ok) { console.log(`FAIL ${name} http ${r.status}`); continue; }
  const body = await r.text();
  const missing = markers.filter(m => !body.includes(m + "(") && !body.includes(m + ",") && !body.includes('"' + m + '"'));
  const out = path.join(dest, name);
  fs.writeFileSync(out, body, "utf8");
  console.log(`OK ${name} ${body.length}B markers=${markers.join(",")} missingMarkers=${missing.length ? missing.join(",") : "-"}`);
}
