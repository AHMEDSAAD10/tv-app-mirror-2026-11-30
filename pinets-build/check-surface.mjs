// Compare the rebuilt bundle's export surface against the published package.
import { pathToFileURL } from 'node:url';

const pub = await import('pinets');
const loc = await import(pathToFileURL('pinets-local/pinets.min.es.js').href);

const a = Object.keys(pub).sort();
const b = Object.keys(loc).sort();
const missing = a.filter((k) => !b.includes(k));
const extra = b.filter((k) => !a.includes(k));
console.log('published', a.length, '| rebuilt', b.length);
console.log('missing in rebuild:', missing.length ? missing.join(', ') : 'none');
console.log('extra in rebuild  :', extra.length ? extra.join(', ') : 'none');
process.exit(missing.length ? 1 : 0);