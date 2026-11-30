const p = require('./patches.js');
const fs = require('fs');
const h = fs.readFileSync('www.tradingview.com/chart/j3mUKCaZ/index.html', 'utf8');
const r = p.applyHtmlPatches(h);
console.log('HTML applied: ' + JSON.stringify(r.applied));
const chk = r.text;
console.log('is_authenticated left: ' + (chk.match(/var is_authenticated/g) || []).length);
console.log('auth_token (JWT) left: ' + (chk.match(/auth_token/g) || []).length);
console.log('account id 27507748 left: ' + /27507748/.test(chk));
console.log('username Ahmed_3 left: ' + /Ahmed_3/.test(chk));
console.log('user stub present: ' + chk.includes('var user = {};'));
console.log('snowplow still enabled: ' + /postPath: '\/com\.tradingview\/track',\s*\},\s*enabled: true\./.test(chk));
console.log('notifications links left: ' + (chk.match(/preconnect (news-streaming-url|chart-storage-notifications)/g) || []).length);
const headAt = chk.indexOf('<head>');
console.log('identity-clean at head offset: ' + (chk.indexOf('<script id="local-identity-clean"') - headAt));
console.log('engine tag at head offset: ' + (chk.indexOf('<script id="app-local-engine"') - headAt));
// JS-side rules against the four key bundles
const bundles = ['69484.110f852d001a66c58730.js', '66286.3c6705775eb66579737c.js', '19553.5fdf7d5f625875bbd025.js'];
for (const b of bundles) {
  const src = fs.readFileSync('static.tradingview.com/static/bundles/' + b, 'utf8');
  const jr = p.applyJsPatches(src);
  console.log(b + ' -> ' + JSON.stringify(jr.applied));
  // verify the patched output actually differs where expected
  if (b.startsWith('19553')) {
    console.log('  isMaxPlan gone: ' + !jr.text.includes('function o(){return r.includes(window.user?.pro_plan)}'));
    console.log('  paywall dict gone: ' + !/You've reached the maximum number/.test(jr.text));
    console.log('  w returns void: ' + jr.text.includes('function w(e,t,n){return void 0}'));
  }
  if (b.startsWith('69484')) console.log('  flag fn neutralized: ' + jr.text.includes('function c(e,t){return!0}'));
  if (b.startsWith('66286')) console.log('  entitlements neutralized: ' + jr.text.includes('l={isFeatureEnabled:e=>!0,featureLimit:e=>999999};'));
}
