// Download live-build chunks into the mirror under the exact filenames the
// (live-build) Monaco workers request. `importScripts`-style worker deps.
import fs from "node:fs";
import path from "node:path";

const dest = "C:/Users/Trading/Documents/Default Project/_captures/tv-app-mirror-dataonly/static.tradingview.com/static/bundles";
const files = (process.argv[2] ? fs.readFileSync(process.argv[2], "utf8") : "").split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
if (!files.length) { console.log("no files"); process.exit(1); }

for (const f of files) {
  const url = "https://static.tradingview.com/static/bundles/" + f;
  try {
    const r = await fetch(url, { redirect: "follow" });
    if (!r.ok) { console.log(`FAIL ${f} http ${r.status}`); continue; }
    const buf = Buffer.from(await r.arrayBuffer());
    fs.writeFileSync(path.join(dest, f), buf);
    console.log(`OK ${f} ${buf.length}B`);
  } catch (e) { console.log(`ERR ${f} ${e.message}`); }
}
