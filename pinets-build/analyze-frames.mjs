import fs from 'node:fs';

// Analyze a length-prefixed frame dump. For every `~m~<digits>~m~` marker,
// verify the declared length lands exactly on the next marker (byte-accurate),
// and report where a byte-based decode and a char-based decode diverge.
const file = process.argv[2] || 'pinets-build/frames/srv.bin';
const buf = fs.readFileSync(file);
let off = 0, frameNo = 0, badFrames = 0, totalParts = 0;
const samples = [];
while (off + 4 <= buf.length) {
  const len = buf.readUInt32BE(off); off += 4;
  const frame = buf.slice(off, off + len); off += len;
  frameNo++;
  // walk ~m~ markers on raw bytes
  let i = 0, parts = 0, bad = 0;
  const problems = [];
  while (i < frame.length) {
    const tag = frame.slice(i, i + 3).toString('latin1');
    if (tag === '~h~') {
      let j = i + 3; while (j < frame.length && frame[j] !== 0x7e) j++;
      i = j; continue;
    }
    if (tag !== '~m~') { i++; continue; }
    let j = i + 3; while (j < frame.length && frame[j] >= 0x30 && frame[j] <= 0x39) j++;
    if (frame.slice(j, j + 3).toString('latin1') !== '~m~') { i++; continue; }
    const declared = parseInt(frame.slice(i + 3, j).toString('latin1'), 10);
    const start = j + 3;
    const end = start + declared;
    const body = frame.slice(start, end);
    const text = body.toString('utf8');
    // char length of body
    let ok = false; try { JSON.parse(text); ok = true; } catch { ok = false; }
    const nextTag = frame.slice(end, end + 3).toString('latin1');
    if (!ok || (nextTag !== '~m~' && nextTag !== '~h~' && end !== frame.length)) {
      bad++; parts++;
      if (problems.length < 3) problems.push({ off: i, declared, charLen: text.length, nextTag, jsonOk: ok, head: text.slice(0, 80) });
    } else { parts++; }
    i = end;
  }
  totalParts += parts;
  if (bad) {
    badFrames++;
    if (samples.length < 5) samples.push({ frameNo, bytes: frame.length, parts, bad, problems });
  }
}
console.log('file', file, 'bytes', buf.length, 'frames', frameNo, 'parts', totalParts, 'badFrames', badFrames);
for (const s of samples) console.log(JSON.stringify(s, null, 2));
