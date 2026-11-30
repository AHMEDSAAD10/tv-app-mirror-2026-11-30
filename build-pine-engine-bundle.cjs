// build-pine-engine-bundle.cjs — rebuild the browser IIFE bundle of pine-engine.
// Mirrors the original build: format iife, global PineEngineLib, browser target.
const path = require('path');
const esbuild = require(path.join(__dirname, 'pinets-build', 'node_modules', 'esbuild', 'lib', 'main.js'));

const outfile = path.join(__dirname, 'app-local', 'pinets', 'pine-engine.browser.js');
const result = esbuild.buildSync({
  entryPoints: [path.join(__dirname, 'pine-engine', 'index.js')],
  bundle: true,
  format: 'iife',
  globalName: 'PineEngineLib',
  platform: 'browser',
  target: ['es2020'],
  legalComments: 'none',
  outfile,
});
if (result.errors && result.errors.length) {
  console.error(result.errors);
  process.exit(1);
}
console.log('built', outfile);