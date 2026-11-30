import fs from 'node:fs';
const txt = fs.readFileSync('pinets-build/dump-server-frames.txt', 'latin1');
// Find declared lengths and look for ~m~329057~m~
const m = txt.match(/~m~(\d+)~m~/g) || [];
const seen = new Set();
for (const s of m) seen.add(s);
console.log('declared markers sample:', [...seen].slice(0, 20).join(' '));

// Re-scan the raw bytes as UTF-8 to compare byte vs char lengths
const buf = fs.readFileSync('pinets-build/dump-server-frames.txt');
const str = buf.toString('utf8');
// find a "m":"qsd" with 'trade_loaded' or large content
let i = 0, count = 0;
while (true) {
  const k = txt.indexOf('~m~', i);
  if (k < 0) break;
  let j = k + 3;
  while (j < txt.length && txt[j] >= '0' && txt[j] <= '9') j++;
  const len = Number(txt.slice(k + 3, j));
  const bodyLat = txt.slice(j + 3, j + 3 + len);
  const nonAscii = (bodyLat.match(/[\u0080-\uffff]/g) || []).length;
  if (nonAscii > 0) {
    // count actual non-ascii raw bytes in the latin1 slice
    const bytes = Buffer.from(bodyLat, 'latin1');
    let nb = 0; for (const b of bytes) if (b > 127) nb++;
    console.log('declared len=', len, 'nonAsciiChars=', nonAscii, 'highBytes=', nb);
    if (++count > 12) break;
  }
  i = j + 3 + len;
}
console.log('done');
