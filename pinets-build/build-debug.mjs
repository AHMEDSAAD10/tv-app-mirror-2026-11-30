// Same graph as build-pinets.mjs, but unminified + inline sourcemap, for reading
// a stack trace in the rebuilt sources. Output: ./pinets-local/debug/pinets.es.js
import * as esbuild from 'esbuild';
import { fileURLToPath } from 'node:url';
import * as path from 'node:path';
import * as fs from 'node:fs';

const here = path.dirname(fileURLToPath(import.meta.url));
const srcRoot = path.join(here, 'pinets-src', 'src');
const outDir = path.join(here, 'pinets-local', 'debug');

function resolveFile(base) {
  for (const candidate of [base, base + '.ts', path.join(base, 'index.ts')]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

const aliasPlugin = {
  name: 'pinets-alias',
  setup(build) {
    build.onResolve({ filter: /^@pinets\// }, (args) => {
      const hit = resolveFile(path.join(srcRoot, args.path.slice('@pinets/'.length)));
      return hit ? { path: hit } : { errors: [{ text: 'unresolved alias ' + args.path }] };
    });
  },
};

fs.mkdirSync(outDir, { recursive: true });
await esbuild.build({
  entryPoints: [path.join(srcRoot, 'index.ts')],
  outfile: path.join(outDir, 'pinets.es.js'),
  bundle: true,
  minify: false,
  sourcemap: 'inline',
  sourcesContent: true,
  target: ['es2020'],
  format: 'esm',
  platform: 'node',
  plugins: [aliasPlugin],
  logLevel: 'warning',
  tsconfigRaw: {
    compilerOptions: { experimentalDecorators: true, useDefineForClassFields: false },
  },
  // Debug build keeps the dump hooks enabled.
  define: { __PINETS_DEBUG_HOOKS__: 'true' },
});
fs.writeFileSync(path.join(outDir, 'package.json'), '{ "type": "module" }\n');
console.log('wrote', path.join(outDir, 'pinets.es.js'));