import fs from 'node:fs';

// Char-based decode, exactly like the app's _decode / splitFrames.
function charDecode(str) {
  const out = [];
  let e = str;
  while (e.length >= 3) {
    if (e.substring(0, 3) !== '~m~') break;
    e = e.substring(3);
    let j = 0;
    while (j < e.length && e.charCodeAt(j) >= 48 && e.charCodeAt(j) <= 57) j++;
    const len = Number(e.substring(0, j));
    e = e.substring(j);
    if (e.substring(0, 3) === '~m~') e = e.substring(3);
    out.push(e.substring(0, len));
    e = e.substring(len);
  }
  if (e.length) out.push(e);
  return out;
}

const file = process.argv[2] || 'pinets-build/frames/srv.bin';
const buf = fs.readFileSync(file);
let off = 0, frameNo = 0, badParts = 0, totalParts = 0, badFrames = 0;
while (off + 4 <= buf.length) {
  const len = buf.readUInt32BE(off); off += 4;
  const frame = buf.slice(off, off + len); off += len;
  frameNo++;
  const str = frame.toString('utf8');
  const parts = charDecode(str);
  let bad = 0;
  for (const p of parts) {
    totalParts++;
    if (p.startsWith('~h~')) continue;
    try { JSON.parse(p); } catch { bad++; badParts++; }
  }
  if (bad) { badFrames++; if (badFrames <= 3) console.log('frame', frameNo, 'parts', parts.length, 'bad', bad); }
}
console.log('file', file, 'frames', frameNo, 'parts', totalParts, 'badParts', badParts, 'badFrames', badFrames);
