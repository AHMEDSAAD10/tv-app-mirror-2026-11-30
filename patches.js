// Local override / patch layer for the mirrored TradingView app.
//
// Every change we make to the mirror's behavior lives here as a find/replace
// rule. serve.js applies these on the fly while serving, so the original
// mirrored files stay pristine and our edits are easy to review, toggle,
// version-control and re-apply after a fresh capture.
//
// NOTE: this layer enforces nothing and adds no rules: every grant rule makes
// a decision point return the "unlimited" answer, strip the identity surfaces,
// and keep non-data services out of the page. Studies themselves are computed
// in-page by the local engine (see app-local/); nothing about them is asked of
// or answered by a plan.

function replaceAll(text, find, replace) {
  return text.split(find).join(replace);
}

// ---------------------------------------------------------------------------
// SINGLE-GRANT RULES
//
// The plan/tier system is not one gate: it is ~1,215 feature-flag call sites
// across 272 bundles, a chart-api entitlement object, a study counter and an
// error/paywall dictionary. None of them are edited per-feature: every family
// collapses at the single decision point it reads, so nothing is ever "cut
// off" and no plan JSON is ever modified.
//
// 1) The feature-flag module (webpack 604122, served inside 69484). The whole
//    isFeatureEnabled family resolves through this one function; always-true
//    means every feature is simply enabled (no plan consulted anywhere).
//    EXCEPTION: the alerts infrastructure toggles must stay false —
//    "alerts-maintenance" is a kill-switch that shows an "Alerts maintenance"
//    popup and disables the alerts log, and "alerts-disable-reconnection-tracker"
//    turns off the push-stream reconnection tracker. Always-true accidentally
//    switched maintenance ON (flags default to false upstream).
const FLAG_DENY = '("alerts-maintenance"===t)||("alerts-disable-reconnection-tracker"===t)';
const FLAG_FIND =
  'function c(e,t){return(!e[t]||-1!==e[t])&&(!!("true"===i.TVLocalStorage.getItem(_+t)||window.is_authenticated&&"true"===window.user?.settings?.[_+t])||!("false"===i.TVLocalStorage.getItem(_+t)||window.is_authenticated&&"false"===window.user?.settings?.[_+t])&&(!!e[t]&&(1===e[t]||(0,s.shouldAffectUser)(t,e[t]))))}';
const FLAG_REPL = 'function c(e,t){return!(' + FLAG_DENY + ')}';

// 2) The chart-api entitlements object (66286): the indicator/forecast cap
//    arbitration. Feature always enabled, limit always unlimited.
const ENTITLEMENTS_FIND =
  'l={isFeatureEnabled:e=>(0,a.enabled)(e),featureLimit:e=>(0,o.ensureNotNull)((0,a.getConfig)(e))[_[e]]};';
const ENTITLEMENTS_REPL = 'l={isFeatureEnabled:e=>!0,featureLimit:e=>999999};';

// 3) The study counter gate (19553): "is this a max-tier plan" is always yes.
const ISMAXPLAN_FIND = 'function o(){return r.includes(window.user?.pro_plan)}';
const ISMAXPLAN_REPL = 'function o(){return!0}';

// 4) The study error module (19553 module 73728): refusals never translate
//    into paywall behaviour or plan vocabulary. `w` (studyErrorBehaviour) is
//    what turns a refusal into a signup/paywall action; `v`/`T`/`E` are the
//    "Upgrade plan to unlock indicator" dictionaries. Neutral text only.
const ERR_W_FIND = 'function w(e,t,n){return e&&!t?{type:"signup"}:n?{type:"paywall",feature:n}:void 0}';
const ERR_W_REPL = 'function w(e,t,n){return void 0}';
const ERR_V_FIND =
  'function v(e,t){return"string"!=typeof e?function(e){return e.ctx?.code===a}(e)?{errorDescription:{error:"You\'ve reached the maximum number of indicators allowed per chart for your current plan.",title:"Upgrade to get more indicators"},studyFeature:"studyLimit",studyAccessBlocked:!0}:t.isForecast()&&e.error.endsWith("indicator available only on our upgraded plans")?{...I(h),studyAccessBlocked:!0}:void 0:_(e)?{errorDescription:{\nerror:"This script is available by invitation only. Contact its author to request access.",title:"Invite-only script",solution_id:o},studyFeature:void 0,studyAccessBlocked:!1}:function(e){return e.startsWith(s)&&!_(e)}(e)?{...T(t),studyAccessBlocked:!0}:void 0}';
const ERR_V_REPL = 'function v(e,t){return void 0}';
const ERR_T_FIND =
  'function T(e){const t=(n=e.packageId,i=e.shortId,g.get(i)??p.get(n));var n,i;return t?I(t):{errorDescription:{error:"This indicator is not available on your current plan.",title:r},studyFeature:void 0}}';
const ERR_T_REPL = 'function T(e){return{errorDescription:{error:"This indicator cannot be computed on this chart.",title:"Access error"},studyFeature:void 0}}';
const ERR_E_FIND = 'function E(e){return{...T(e),studyAccessBlocked:!0}}';
const ERR_E_REPL =
  'function E(e){return{errorDescription:{error:"This indicator cannot be computed on this chart.",title:"Access error"},studyFeature:void 0,studyAccessBlocked:!0}}';

// 5) The regwall family: the opener `runOrSignInWithWall` (module 359487) is
//    duplicated across many bundles with different minified names, so the
//    rule is name-agnostic and matches the body shape. It always runs the
//    action and never shows the wall.
const REGWALL_RE =
  /async function ([A-Za-z_$][\w$]*)\(([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*)=\{\}\)\{const\{skipOnWidget:[A-Za-z_$][\w$]*=!1,\.\.\.[A-Za-z_$][\w$]*\}=\5;if\([A-Za-z_$][\w$]*&&\(0,[A-Za-z_$][\w$]*\.isFeaturesetEnabled\)\("widget"\)\|\|window\.is_authenticated\)return \3\(\),\{shown:!1\};const\{source:[A-Za-z_$][\w$]*\}=\4;return\(0,[A-Za-z_$][\w$]*\.isOnMobileAppPage\)\("any"\)\?\(\(0,[A-Za-z_$][\w$]*\.runOrSignIn\)\(\3,\{source:[A-Za-z_$][\w$]*,feature:\2\}\),\{shown:!1\}\):\(0,[A-Za-z_$][\w$]*\.openWall\)\([A-Za-z_$][\w$]*\.REGWALL_KIND,\{\.\.\.\4,feature:\2,onSigninSuccess:\3\},[A-Za-z_$][\w$]*\)\}/g;
const REGWALL_REPL = 'async function $1($2,$3,$4,$5={}){return $3(),{shown:!1}}';

// The A/B "hard registration popup" (go-register-dialog) does worse than
// show a dialog: its trigger also FORBIDS the data socket until sign-in.
// Neither renaming its flag key nor flag tricks can stop it, because the
// single-grant flag rule makes every key read enabled. The trigger function
// itself is removed (anchored at its unique evercookie flag read).
const ABPOPUP_RE =
  /async function ([A-Za-z_$][\w$]*)\(e=\{\}\)\{const ([A-Za-z_$][\w$]*)=\(0,[A-Za-z_$][\w$]*\.isFeatureEnabled\)\("enable_sign_in_popup_with_evercookie"\),[\s\S]*?\(e\)\}\),[A-Za-z_$][\w$]*\)\}/;
const ABPOPUP_REPL = 'async function $1(e={}){}';

// 6) Non-data hosts that build their URL at runtime: scanner host (env +
//    bundled fallback) and the Google sign-in script probe, all resolved
//    locally. Absolute local origin, because some consumers construct URLs
//    with the one-argument URL constructor, which needs an absolute base
//    (a relative "/host..." throws). Same origin as the page, so requests
//    stay local with no CORS involved.
const LOCAL_PORT = Number(process.env.PORT) || 8288;
const LOCAL_ORIGIN = 'http://127.0.0.1:' + LOCAL_PORT;
const SCANNER_HOST_FIND = '"https://scanner.tradingview.com"';
const SCANNER_HOST_REPL = '"' + LOCAL_ORIGIN + '/scanner.tradingview.com"';
const GSI_FIND = 'https://accounts.google.com/gsi/client';
const GSI_REPL = '/local-gsi.js';
// 7) The marketing-pixel family (facebook/twitter/cm360/ga) is gated by one
//    module (webpack 832454). All three gates read flags; and `createImage`
//    is the tiny function that fires every pixel. No gate passes, no image.
const MKT_GA_FIND = 'function a(){return(0,o.isFeatureEnabled)("marketing-analytics")}';
const MKT_GA_REPL = 'function a(){return!1}';
const MKT_ADW_FIND = 'function s(){return(0,o.isFeatureEnabled)("adwords-analytics")}';
const MKT_ADW_REPL = 'function s(){return!1}';
const MKT_CM_FIND = 'function c(){return(0,o.isFeatureEnabled)("cm360-analytics")}';
const MKT_CM_REPL = 'function c(){return!1}';
const MKT_IMG_FIND = 'function r(e){const t=document.createElement("img");return t.src=e,t}';
const MKT_IMG_REPL = 'function r(e){return null}';

// 8) HTML env hosts for services that build URLs at runtime. The page XHR
//    long-polls the news realtime channel (same-origin http, NOT a socket —
//    a ws:// value here makes Chrome reject every XHR on scheme), so it must
//    point at serve.js's notifications stub; the earnings calendar shares
//    the scanner host (captured).
const NEWS_STREAM_FIND = 'window.NEWS_STREAMING_URL = "https://notifications.tradingview.com/news/channel"';
const NEWS_STREAM_REPL = 'window.NEWS_STREAMING_URL = "' + LOCAL_ORIGIN + '/notifications.tradingview.com/news/channel"';
const EARNINGS_CAL_FIND = 'window.EARNINGS_CALENDAR_URL = "https://scanner.tradingview.com"';
const EARNINGS_CAL_REPL = 'window.EARNINGS_CALENDAR_URL = "' + LOCAL_ORIGIN + '/scanner.tradingview.com"';

// Hard watchlist cap (1000) + the "tiered limits" gate that reads the plan.
const WATCHLIST_CAP_FIND =
  'const a=1e3;function c(){return(0,o.isFeatureEnabled)("watchlist_symbols_tiered_limits")' +
  '?(0,n.getConfig)(i.ProductFeatures.WATCHLIST_SYMBOLS)?.limit??a:a}';
const WATCHLIST_CAP_REPL = 'const a=999999;function c(){return a}';

// Multiple watchlists required a paid plan; drop that requirement.
//
// This gate is duplicated across 6 bundles with a different minified function
// name in each (`_`, `L`, `E`, `w`, `k`, `x`), so we match the expression body
// instead of the whole function.
const MULTI_LISTS_FIND =
  '("multiple_watchlists")&&window.user&&Boolean(window.user.is_pro)';
const MULTI_LISTS_REPL = '("multiple_watchlists")||!0';

// ---------------------------------------------------------------------------
// Kill the paywall entirely.
//
// The app is not connected to TradingView's backend, so a paywall only ever
// hides local functionality. The `openPaywall` wrapper is duplicated across
// ~37 bundles with a different minified function name in each, but its body is
// always the same call. Match the call body and turn it into a no-op:
//   return(0,<a>.openWall)(<b>.PAYWALL_KIND,{...<c>,feature:e},<d>)
const PAYWALL_RE =
  /return\(0,([A-Za-z_$][\w$]*)\.openWall\)\(([A-Za-z_$][\w$]*)\.PAYWALL_KIND,\{\.\.\.([A-Za-z_$][\w$]*),feature:e\},([A-Za-z_$][\w$]*)\)/g;
const PAYWALL_REPL = 'return null';

// Some code calls the wall opener directly with the paywall kind (Go-Pro
// buttons). Short-circuit those at the source in the walls module:
//   openWall:(e,t,n={})=>l(e).tryIntercept(t.feature)?Promise.resolve({shown:!1}):...
// becomes
//   openWall:(e,t,n={})=>"paywall"===e||l(e).tryIntercept(t.feature)?...
const OPENWALL_RE =
  /(openWall:\(([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*)=\{\}\)=>)([A-Za-z_$][\w$]*)\(([A-Za-z_$][\w$]*)\)\.tryIntercept\(([A-Za-z_$][\w$]*)\.feature\)/g;
const OPENWALL_REPL = '$1"paywall"===$2||$5($6).tryIntercept($7.feature)';

// Flagging a symbol is restricted to the red list unless the
// `MULTIFLAGGED_SYMBOLS_LISTS` product feature reads as enabled:
//   function I(e){return n.ListColor.Red===e||(0,w.enabled)(N.ProductFeatures.MULTIFLAGGED_SYMBOLS_LISTS)}
// `_restrictedMarkSymbols` only dispatches the mark action when `I(color)` is
// true, so with the feature off, flagging green/blue/... silently does nothing
// (no list is created, the symbol is not moved). Grant every color.
const MULTIFLAG_GATE_RE =
  /function ([A-Za-z_$][\w$]*)\(([A-Za-z_$][\w$]*)\)\{return ([A-Za-z_$][\w$]*)\.ListColor\.Red===\2\|\|\(0,([A-Za-z_$][\w$]*)\.enabled\)\(([A-Za-z_$][\w$]*)\.ProductFeatures\.MULTIFLAGGED_SYMBOLS_LISTS\)\}/g;
const MULTIFLAG_GATE_REPL = 'function $1($2){return!0}';

// Colored ("flagged symbols") watchlists must behave like normal watchlists:
// flagging a symbol with a color must create/use that color's list AND make it
// available in the watchlist panel's list switcher.
//
// The panel only lists other watchlists through the "Recently used" section,
// which is fed by `recentSymbolListsService` (settings key `symbollist.recents`).
// That service is only updated when a list is explicitly selected, never when a
// symbol is flagged, so a freshly used color never shows up there.
//
// `MarkedSymbolsListService` (webpack module 606846) is the single choke point
// every flag path funnels through (`setSymbolsColor` for one/selected symbols,
// `markMany` for many), so register the color as recently-used there. The
// service lives in another chunk; `s(210802)` is this module's webpack require,
// which resolves it once that chunk is loaded (guarded for the pre-load case).
// Unflagging must also record the symbol in the special "Deleted symbols"
// list, exactly like removing a symbol from a watchlist already does
// (module 80322 `h()` dispatches `addWatchlistSymbolsThunk` /
// `createWatchlistThunk` for `DELETED_SYMBOLS_LIST_ID`). Every unflag path
// (legend toggle, context-menu "Unflag", palette toggle, Alt+Enter, bulk
// unflag) funnels through `MarkedSymbolsListService.setSymbolsColor(syms, null)`,
// so hook that: when the color is `null` and the symbols currently carry a
// color, append them to the Deleted symbols list.
//
//   s(188854) = DELETED_SYMBOLS_LIST_ID        (symbol-list-service chunk)
//   s(175802) = getCustomListById selector      (loaded with watchlist-widget)
//   s(857478) = addWatchlistSymbolsThunk / createWatchlistThunk
// The list itself is localStorage-backed and intercepted by the client API
// wrapper, so this works without any server persistence.
const UNFLAG_DELETED_SNIPPET =
  'try{if(null===t&&e&&e.length){' +
  'var G=s(188854).DELETED_SYMBOLS_LIST_ID,K=s(175802),T=s(857478),' +
  'Q=this,W=(this._model&&this._model._service&&this._model._service.store)||null;' +
  'if(W){var A=e.filter((function(y){return null!==Q.getSymbolColor(y)}));' +
  'if(A.length){var L=K.getCustomListById(W.getState(),G);' +
  'W.dispatch(L?T.addWatchlistSymbolsThunk(null,L,A):' +
  'T.createWatchlistThunk({id:G,name:"Deleted symbols",type:"custom",shared:!1,symbols:A}))' +
  '}}}}catch(x){}';

const FLAG_RECENTS_SET_FIND =
  'setSymbolsColor(e,t){0!==e.length&&this._runWithSync((()=>{this._model.setSymbolsColor(e,t)}))}';
const FLAG_RECENTS_SET_REPL =
  'setSymbolsColor(e,t){try{if(t){var r=s(210802).recentSymbolListsService();' +
  'r&&r.add({type:"color",id:t,color:t})}}catch(x){}' +
  UNFLAG_DELETED_SNIPPET +
  '0!==e.length&&this._runWithSync((()=>{this._model.setSymbolsColor(e,t)}))}';

// Removing a symbol from a custom watchlist is not always routed through the
// watchlist-widget handler that explicitly records it in "Deleted symbols":
// e.g. toggling a list off in the row context menu dispatches
// `removeWatchlistSymbolsThunk` directly. Centralize the behaviour in that
// thunk (webpack module 857478) so every custom-list removal is captured.
// `N` (list id / isDeletedSymbolsList), `p` (getCustomListById), `W`
// (addWatchlistSymbolsThunk) and `P` (createWatchlistThunk) are already
// imported/defined in this module. Skip the Deleted list itself and
// section separators; duplicate adds are harmless (the store dedupes).
const REMOVE_SYMBOLS_DELETED_FIND =
  'function V(e,t,a){const o=(0,r.service)(l.SYMBOL_LIST_REPOSITORY_BACKEND_SERVICE);' +
  'return async(n,s)=>{n((0,i.exclude)({id:t.id,symbols:a,actionTimestamp:(0,T.crosstabMonotonicTimestamp)()}));';
const REMOVE_SYMBOLS_DELETED_REPL =
  'function V(e,t,a){const o=(0,r.service)(l.SYMBOL_LIST_REPOSITORY_BACKEND_SERVICE);' +
  'return async(n,s)=>{try{if(!(0,N.isDeletedSymbolsList)(t.id)){' +
  'var _dd=(0,p.getCustomListById)(s(),N.DELETED_SYMBOLS_LIST_ID),' +
  '_sy=a.filter((function(y){return 0!==y.indexOf("###")}));' +
  'if(_sy.length)n(_dd?W(null,_dd,_sy):' +
  'P({id:N.DELETED_SYMBOLS_LIST_ID,name:"Deleted symbols",type:"custom",shared:!1,symbols:_sy}))' +
  '}}catch(_de){}' +
  'n((0,i.exclude)({id:t.id,symbols:a,actionTimestamp:(0,T.crosstabMonotonicTimestamp)()}));';

// Bulk "clear all flags" bypasses `setSymbolsColor` and dispatches a reset on
// the model. Snapshot every currently-colored symbol and record it in the
// Deleted symbols list as well.
const CLEAR_ALL_DELETED_FIND =
  'clearAllSymbolsColor(){this._runWithSync((()=>{this._model.clearAllSymbolsColor()}))}';
const CLEAR_ALL_DELETED_REPL =
  'clearAllSymbolsColor(){try{var Q=this,W=(this._model&&this._model._service&&this._model._service.store)||null;' +
  'if(W){var A=[];try{var Mm=Q._model.getLists();' +
  'Mm&&Mm.forEach((function(set){set&&set.forEach((function(y){A.push(y)}))}))}catch(x){}' +
  'if(A.length){var G=s(188854).DELETED_SYMBOLS_LIST_ID,K=s(175802),T=s(857478);' +
  'var L=K.getCustomListById(W.getState(),G);' +
  'W.dispatch(L?T.addWatchlistSymbolsThunk(null,L,A):' +
  'T.createWatchlistThunk({id:G,name:"Deleted symbols",type:"custom",shared:!1,symbols:A}))' +
  '}}}catch(x){}this._runWithSync((()=>{this._model.clearAllSymbolsColor()}))}';
const FLAG_RECENTS_MANY_FIND =
  'markMany(e){this._runWithSync((()=>{this._model.markMany(e)}))}';
const FLAG_RECENTS_MANY_REPL =
  'markMany(e){try{var t=e&&e.color;if(t){var r=s(210802).recentSymbolListsService();' +
  'r&&r.add({type:"color",id:t,color:t})}}catch(x){}' +
  'this._runWithSync((()=>{this._model.markMany(e)}))}';

// The watchlist panel's list switcher only lists other watchlists through its
// "Recently used" section, and that section is built from `symbollist.recents`
// (see FLAG_RECENTS_*). Recents aren't restored from our on-disk settings store
// on load, so a color added at runtime would vanish on reload. Make the section
// self-sufficient instead: prepend every non-empty colored list that is present
// in the current store, so a color's watchlist is always selectable in the
// panel as long as it exists and holds symbols -- exactly how TradingView
// surfaces "Red list" once you flag something.
//
// `useRecentlyUsedLists(lists, activeId, includeHot)` (webpack module 184478)
// receives `lists` = all custom + colored lists. We seed its memo with the
// colored ones (deduping against what recents already provided).
const RECENT_COLORS_FIND =
  'if(!a.length)return a;const o=n||!!a.find((e=>"hot"!==e.type));' +
  'return e.length&&o?a.filter((o=>';
const RECENT_COLORS_REPL =
  'const A=a.slice();if(e&&e.length)for(let k=0;k<e.length;k++){const L=e[k];' +
  'if(L&&"colored"===L.type&&L.symbols&&L.symbols.length>0&&' +
  '!A.some((x=>"color"===x.type&&x.id===L.id)))A.push({type:"color",id:L.id,color:L.color})}' +
  'if(!A.length)return A;const o=n||!!A.find((e=>"hot"!==e.type));' +
  'return e.length&&o?A.filter((o=>';
const RECENT_COLORS_TAIL_FIND =
  'Boolean(e.find((e=>e.id===o.id&&e.type===o.type))))):a}),[e,a,t,n])';
const RECENT_COLORS_TAIL_REPL =
  'Boolean(e.find((e=>e.id===o.id&&e.type===o.type))))):A}),[e,a,t,n])';

// `featureCheck` falls back to the plan config; make the fallback always grant.
//   default:return(0,<a>.enabled)(e,n)   ->   default:return!0
const FEATURECHECK_RE = /default:return\(0,([A-Za-z_$][\w$]*)\.enabled\)\(([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*)\)/g;
const FEATURECHECK_REPL = 'default:return!0';

// Rows at index >= 30 inside a watchlist were rendered as "locked" (quote
// values hidden, replaced by an "Upgrade to access" button) purely because of
// this client-side feature flag:
//   const Dt = isFeatureEnabled("watchlist_free_user_symbols_data_limit");
//   function Wt(e){ return Dt && e>=30 && !window.user?.is_pro }
// Point the flag at a key that does not exist so it resolves to false and every
// row renders normally.
const WL_FREE_LOCK_FIND = '"watchlist_free_user_symbols_data_limit"';
const WL_FREE_LOCK_REPL = '"watchlist_free_user_symbols_data_limit_off"';

// The watchlist repository backend (bundle 85084, the service factory's
// repository class) keeps two implementations behind `window.is_authenticated`:
//
//   this._current = isAuthenticated ? <repository> : new <Guest>(demoMap[locale] ?? demoMap.default)
//
// The signed-in repository is a module of plain functions that fetch
// `/api/v1/symbols_list/...` — served locally by symbols-api.js on top of the
// cloud db. The guest fallback holds ONE baked-in demo list (locale-keyed demo
// symbols compiled into the bundle — the "INDICES"/"STOCKS" rows the panel
// showed). The mirror carries no TradingView identity (identity:user-stubbed
// keeps `var user = {}`), so `window.is_authenticated` is undefined and the
// demo list always won: the panel never even called the local API, despite it
// being fully wired. Choose the repository-backed implementation
// unconditionally: the local session IS signed in — to the local backend —
// and no flag, token or identity field is consulted.
const WL_REPO_GUEST_FIND = 'this._current=t?d:new T(a[window.locale]??a.default)';
const WL_REPO_GUEST_REPL = 'this._current=d';

// ---------------------------------------------------------------------------
// Custom intervals (e.g. 4m / 7m) and seconds intervals.
//
// `IntervalsService.add(multiplier, unit, onGoPro)` bails out for free users
// before ever saving the custom interval:
//   add(e,t,i){ if(!window.user.is_pro&&i) return i(),null; ... }
// The `i` callback shows the (now no-op) paywall, so the interval silently
// never gets added. Drop the is_pro requirement; keep the callback call so any
// caller that expects a return value still behaves.
//
// The featureset side (`isFeaturesetEnabled("custom_resolutions")`) is handled
// in applyHtmlPatches by adding it to window.__initialEnabledFeaturesets.
const INTERVAL_ADD_GATE_RE =
  /if\(!window\.user\.is_pro&&([A-Za-z_$][\w$]*)\)return \1\(\),null;/g;
const INTERVAL_ADD_GATE_REPL = 'if(!1&&$1)return $1(),null;';

// ---------------------------------------------------------------------------
// End-of-series "Power up your plan" banner.
//
// When the feed stops at its free-tier history cap it reports
// `endOfDataType === "limit"`. The chart then renders an inline banner offering
// a plan upgrade. We are not enforcing any plan limit locally (and the cap is
// the feed's own), so hide the banner: `_prepareDataForValidation` returns null
// and the banner/dialog is cleared.
const END_OF_SERIES_FIND =
  'if(this._series.status()===L.Status.Loading||this._series.requestMoreDataAvailable())return null;';
const END_OF_SERIES_REPL = 'return null;';

// The banner also has a DOM overlay component whose `_rebuild` re-shows the
// element whenever the series is at the history limit. Keep it permanently
// hidden there too (the canvas renderer above only covers the inline icon).
const END_OF_SERIES_DOM_FIND = '_rebuild(){this._element.classList.toggle(u,!1),this._currentHeight=0,';
const END_OF_SERIES_DOM_REPL = '_rebuild(){this._element.classList.toggle(u,!1);return;';

// ---------------------------------------------------------------------------
// Symbol search: the app builds https://symbol-search.tradingview.com/... which
// is cross-origin and not captured. Route it through the local /__ss/ proxy.
const SS_FIND =
  'function f(e){let t="https://"+(0,o.requireEnvValue)("SS_HOST");const r=(0,c.isProd)()?0:1;' +
  't+=S[r][e?0:1];const l=(0,o.getEnvValue)("SS_URL");return l&&(t=l),t}';
const SS_REPL =
  'function f(e){const r=(0,c.isProd)()?0:1;return"/__ss"+S[r][e?0:1]}';

// ---------------------------------------------------------------------------
// WebSocket latency ping.
//
// The data-feed client periodically measures round-trip latency by opening an
// XMLHttpRequest to `<feed-host>/ping`. It rebuilds the URL with
// `e.pathname+="ping", e.protocol="https:"`, but our local re-origin proxy
// (wsproxy) speaks plain HTTP, so a forced https URL throws an SSL error every
// 10s. Match the host's actual protocol instead.
const PING_PROTOCOL_FIND = 'e.pathname+="ping",e.protocol="https:"';
const PING_PROTOCOL_REPL = 'e.pathname+="ping",e.protocol="http:"';

// The chart-events (economic calendar) client rebuilds its request URL with
// `new URL(this._url)`. serve.js rewrites the calendar host to a root-relative
// path, so the one-arg URL constructor throws "Invalid URL" on every poll.
// Give it the page origin as a base so the local path resolves.
const EVENTS_URL_FIND = '_getRequestData(e,t,r=!0){const o=new URL(this._url);';
const EVENTS_URL_REPL = '_getRequestData(e,t,r=!0){const o=new URL(this._url,location.origin);';

// Same "Invalid URL" class as the calendar client above: the screener facade
// host is served root-relative (window.initData.SCREENER_FACADE_HOST =
// "/screener-facade.tradingview.com/screener-facade"), but the facade API URL
// builder calls `new URL(...)` with no base, which throws and leaves the
// Screeners side panel empty. Give it the page origin as a base. Two bundles
// carry the builder (the panel and the copilot dialog) with different minified
// names, so match both.
const FACADE_URL_PAIRS = [
  ['new URL(`${(0,a.getInitDataField)("SCREENER_FACADE_HOST")}/api/v1${e}`)',
   'new URL(`${(0,a.getInitDataField)("SCREENER_FACADE_HOST")}/api/v1${e}`,location.origin)'],
  ['new URL(`${(0,s.getInitDataField)("SCREENER_FACADE_HOST")}/api/v1${e}`)',
   'new URL(`${(0,s.getInitDataField)("SCREENER_FACADE_HOST")}/api/v1${e}`,location.origin)'],
];

// The built-in "screener" side panel is lazy-loaded from chunks (and a scanner
// backend URL) that this mirror does not have, so auto-restoring it throws
// "Invalid URL" on every load. The user is replacing the right panel with their
// own scanner anyway, so skip restoring just that panel. Opening it manually
// still behaves as before.
const SIDE_PANEL_FIND =
  't.register(e),this._chartPageGrid?.persistedState().value().activePanels.includes(e.id)&&t.show(e.id,void 0,{notTrackEvent:!0})';
const SIDE_PANEL_REPL =
  't.register(e),this._chartPageGrid?.persistedState().value().activePanels.includes(e.id)&&"screener"!==e.id&&t.show(e.id,void 0,{notTrackEvent:!0})';

// 15) "My scripts" tab: the saved-scripts list is auth-gated client-side
//     (requestUserScripts resolves [] when window.is_authenticated is false).
//     The mirror keeps a data-only session but still stores user scripts
//     locally, so that single guard is bypassed; the list then flows through
//     the real pine-facade path (list?filter=saved, serviced by serve.js), and
//     the real add flow (is_auth_to_get -> translate -> create_study) follows.
const USER_SCRIPTS_FIND = '"Pine","ScriptLib.requestUserScripts"),!window.is_authenticated)return Promise.resolve([])';
const USER_SCRIPTS_REPL = '"Pine","ScriptLib.requestUserScripts"),false)return Promise.resolve([])';

// 16b) Pine editor language server: any `//@version=` below 6 is flagged as
//      "Pine Script version N is outdated" — a warning squiggle + hover the
//      user cannot dismiss. The mirror's PineTS engine runs v3–v5 scripts
//      natively, so that one diagnostic is suppressed (the LSP worker still
//      parses/validates everything else). The diagnostic object is dropped at
//      its single push site, just before it is added to the returned array.
const PINE_OUTDATED_FIND = 'e&&a.push(this._createOutdateWarning(o,t.token))';
const PINE_OUTDATED_REPL = '0';

// 16) Coach marks / hints must stay dismissed. Their "seen" state is stored
//     through the settings module (webpack 404906), which is duplicated in
//     several bundles with different minified names. Two links made the state
//     never stick:
//       * the save flush is short-circuited by the `disable_save_settings`
//         feature toggle (always-true in this build), so the POST to
//         /savesettings/ never fires;
//       * the chart page never feeds the saved settings back into the model,
//         so a persisted key is unknown on the next load.
//     `disable_save_settings` is added to the feature-off list (6b). Here the
//     settings getter gets a fallback to `window.__LOCAL_SETTINGS__`, which
//     serve.js injects with the persisted hint keys before any bundle runs.
//     Anchor on the getter's neighbour (getJSON calls it) so unrelated
//     map-lookup helpers are never touched.
const SETTINGS_GET_RE =
  /function ([A-Za-z_$][\w$]*)\(([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*)\)\{const ([A-Za-z_$][\w$]*)=([A-Za-z_$][\w$]*)\[\2\];return \4\?\?\3\}function ([A-Za-z_$][\w$]*)\(\2,\3\)\{const \4=\1\(\2/g;
const SETTINGS_GET_REPL =
  'function $1($2,$3){const $4=$5[$2];if(null!=$4)return $4;var q=window.__LOCAL_SETTINGS__;if(q&&null!=q[$2])return q[$2];return $3}function $6($2,$3){const $4=$1($2';

// 17) Right-rail "Products" / "Social" menu. Bundle 65461 enumerates every
//     sidebar entry as one array literal: `;return[new Ctor({name:"<slug>",...
//     ...}),new Ctor({...}),...]`. The mirror does not serve Copilot, Yield
//     Curves, Options, Macro Maps, Community, Notifications or Chats, so those
//     seven entries are deleted from the served bundle. Gone entirely: no menu
//     slot, no DOM, no route. The remaining entries are untouched.
const MENU_REMOVE_NAMES = [
  'copilot-dialog-button',
  'yield-curves-builder-dialog-button',
  'options-builder-dialog-button',
  'macro-maps-builder-dialog-button',
  'community-hub-button',
  'notifications-button',
  'chats-button',
];

// Delete one whole `new Ctor({...})` entry (and the comma that separates it from
// its neighbours) from the enumerator array. String-literal aware so braces
// inside quotes never unbalance the scan.
function removeMenuEntries(text) {
  let removed = 0;
  for (const slug of MENU_REMOVE_NAMES) {
    const at = 'name:"' + slug + '"';
    for (;;) {
      const hit = text.indexOf(at);
      if (hit === -1) break;
      const start = text.lastIndexOf('new ', hit);
      const open = text.lastIndexOf('{', hit);
      if (start === -1 || open === -1 || open < start) break;
      let i = open;
      let depth = 0;
      let end = -1;
      for (; i < text.length; i++) {
        const ch = text[i];
        if (ch === '{') depth++;
        else if (ch === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
        else if (ch === '"' || ch === "'" || ch === '`') {
          const q = ch; i++;
          while (i < text.length) { const cc = text[i]; if (cc === '\\') { i += 2; continue; } if (cc === q) break; i++; }
        }
      }
      if (end === -1) break;
      const afterParen = text[end] === ')' ? end + 1 : end;
      let cutStart = start;
      let cutEnd = afterParen;
      if (text[afterParen] === ',') cutEnd = afterParen + 1;
      else if (text[start - 1] === ',') cutStart = start - 1;
      text = text.slice(0, cutStart) + text.slice(cutEnd);
      removed++;
    }
  }
  return { text, removed };
}

function applyJsPatches(text) {
  const applied = [];

  // 1) Single-grant: feature flags, chart-api entitlements, study gate.
  {
    const n = (text.match(FEATURECHECK_RE) || []).length;
    if (n) {
      text = text.replace(FEATURECHECK_RE, FEATURECHECK_REPL);
      applied.push('featurecheck-true x' + n);
    }
  }
  if (text.includes(FLAG_FIND)) {
    text = replaceAll(text, FLAG_FIND, FLAG_REPL);
    applied.push('feature-flags-always-enabled');
  }
  if (text.includes(ENTITLEMENTS_FIND)) {
    text = replaceAll(text, ENTITLEMENTS_FIND, ENTITLEMENTS_REPL);
    applied.push('chartapi-entitlements-unlimited');
  }
  if (text.includes(ISMAXPLAN_FIND)) {
    text = replaceAll(text, ISMAXPLAN_FIND, ISMAXPLAN_REPL);
    applied.push('study-counter-gate-pass');
  }

  // 1b) Study errors carry no paywall behaviour or plan vocabulary.
  for (const [f, r, label] of [
    [ERR_W_FIND, ERR_W_REPL, 'study-error-behaviour-none'],
    [ERR_V_FIND, ERR_V_REPL, 'study-error-dicts-no-2'],
    [ERR_T_FIND, ERR_T_REPL, 'study-error-dicts-no-3'],
    [ERR_E_FIND, ERR_E_REPL, 'study-error-dicts-no-4'],
  ]) {
    if (text.includes(f)) { text = replaceAll(text, f, r); applied.push(label); }
  }

  // 1c) Regwall opener is a no-op that always runs the action (all copies).
  {
    const n = (text.match(REGWALL_RE) || []).length;
    if (n) {
      text = text.replace(REGWALL_RE, REGWALL_REPL);
      applied.push('regwall-opener-transparent x' + n);
    }
  }
  // The A/B signup popup trigger (incl. its socket forbid) is removed.
  if (ABPOPUP_RE.test(text)) {
    text = text.replace(ABPOPUP_RE, ABPOPUP_REPL);
    applied.push('ab-signup-popup-off');
  }

  // 1d) Runtime-built non-data URLs resolve locally.
  if (text.includes(SCANNER_HOST_FIND)) {
    text = replaceAll(text, SCANNER_HOST_FIND, SCANNER_HOST_REPL);
    applied.push('scanner-host-local');
  }
  if (text.includes(GSI_FIND)) {
    text = replaceAll(text, GSI_FIND, GSI_REPL);
    applied.push('google-signin-local');
  }

  // 1e) Marketing pixels: every gate reads false and the image seeder no-ops.
  for (const [f, r, label] of [
    [MKT_GA_FIND, MKT_GA_REPL, 'mkt-ga-off'],
    [MKT_ADW_FIND, MKT_ADW_REPL, 'mkt-adwords-off'],
    [MKT_CM_FIND, MKT_CM_REPL, 'mkt-cm360-off'],
    [MKT_IMG_FIND, MKT_IMG_REPL, 'mkt-createImage-noop'],
  ]) {
    if (text.includes(f)) { text = replaceAll(text, f, r); applied.push(label); }
  }

  // 3) Watchlist hard cap.
  if (text.includes(WATCHLIST_CAP_FIND)) {
    text = replaceAll(text, WATCHLIST_CAP_FIND, WATCHLIST_CAP_REPL);
    applied.push('watchlist-hard-cap');
  }

  // 4) Multiple watchlists gate.
  if (text.includes(MULTI_LISTS_FIND)) {
    text = replaceAll(text, MULTI_LISTS_FIND, MULTI_LISTS_REPL);
    applied.push('multiple-watchlists');
  }

  // 4b) Watchlist backend: always the repository-backed implementation (the
  //     signed-in one), which reads/writes the local /api/v1/symbols_list API.
  if (text.includes(WL_REPO_GUEST_FIND)) {
    text = replaceAll(text, WL_REPO_GUEST_FIND, WL_REPO_GUEST_REPL);
    applied.push('watchlist-backend-repository');
  }

  // 5) Symbol search -> local proxy (fixes the endless spinner).
  if (text.includes(SS_FIND)) {
    text = replaceAll(text, SS_FIND, SS_REPL);
    applied.push('symbol-search-proxy');
  }

  // 6) Kill the paywall wrapper wherever it appears.
  {
    const n = (text.match(PAYWALL_RE) || []).length;
    if (n) {
      text = text.replace(PAYWALL_RE, PAYWALL_REPL);
      applied.push('paywall-noop x' + n);
    }
  }

  // 6b) On-load account popups never exist. These dialogs belong to the real
  //     account lifecycle (password-change suggestion, subscriber-status
  //     declaration, seasonal account promo) and must never appear for any
  //     user of the mirror.
  //
  //     IMPORTANT: these are gated by `isFeatureEnabled("<name>")`, and that
  //     helper is **opt-out** — it returns TRUE for any name it does not know
  //     (verified live: isFeatureEnabled("change_password_suggestion_popup"),
  //     ("never_...") and ("enable_christmas_popup") all return true). Renaming
  //     the string therefore disables nothing. Rewrite the whole guard call to
  //     the literal `false` so the surrounding `&&` chain short-circuits.
  for (const name of [
    'change_password_suggestion_popup',
    'enable_declaration_popup_on_load',
    'enable_christmas_popup',
    // Saved-scripts paywall: with this feature "enabled" the editor asks the
    // server for a `SAVED_PINE_SCRIPTS` limit and blocks saving / reopening
    // scripts past it (`isSaveBlockedByPaywall`, `isSavedScriptOpenLimited`).
    // The mirror stores scripts locally with no limit, so the guard in module
    // 961625 is forced to the literal `false` (its helper then returns null =
    // "no paywall"). Verified: `pine_free_saved_scripts_limit`.
    'pine_free_saved_scripts_limit',
    // Settings persistence: this toggle made the app skip every POST to
    // /savesettings/, so hint/coach-mark dismissals (and all UI preferences)
    // were silently dropped. Turned off so dismissals stick.
    'disable_save_settings',
  ]) {
    const re = new RegExp('\\(0,\\w+\\.isFeature(?:set)?Enabled\\)\\("' + name + '"\\)', 'g');
    if (re.test(text)) {
      text = text.replace(re, 'false');
      applied.push('feature-off:' + name);
    }
  }
  {
    const f = 'e!==window.user.username&&(ie.TVLocalStorage.setItem("last_username",window.user.username),';
    if (text.includes(f)) {
      text = replaceAll(text, f, 'false&&' + f);
      applied.push('paid-account-check-off');
    }
  }

  // 6c) Settings getter: fall back to the persisted hint map injected by
  //     serve.js, so a dismissal saved through /savesettings/ is visible on the
  //     next load even though the chart page never asks the server for it.
  {
    const n = (text.match(SETTINGS_GET_RE) || []).length;
    if (n) {
      text = text.replace(SETTINGS_GET_RE, SETTINGS_GET_REPL);
      applied.push('hint-settings-persist x' + n);
    }
  }

  // 7) Short-circuit direct paywall opens in the walls module.
  {
    const n = (text.match(OPENWALL_RE) || []).length;
    if (n) {
      text = text.replace(OPENWALL_RE, OPENWALL_REPL);
      applied.push('openwall-paywall x' + n);
    }
  }

  // 8) Allow flagging a symbol in any color, not just red.
  {
    const n = (text.match(MULTIFLAG_GATE_RE) || []).length;
    if (n) {
      text = text.replace(MULTIFLAG_GATE_RE, MULTIFLAG_GATE_REPL);
      applied.push('multiflag-colors x' + n);
    }
  }

  // 8c) Flagging a symbol with a color registers that color's watchlist as
  //     recently-used so it appears in the watchlist panel's list switcher.
  {
    let n = 0;
    if (text.includes(FLAG_RECENTS_SET_FIND)) {
      text = replaceAll(text, FLAG_RECENTS_SET_FIND, FLAG_RECENTS_SET_REPL);
      n++;
    }
    if (text.includes(FLAG_RECENTS_MANY_FIND)) {
      text = replaceAll(text, FLAG_RECENTS_MANY_FIND, FLAG_RECENTS_MANY_REPL);
      n++;
    }
    if (n) applied.push('flag-recents+unflag-deleted x' + n);
  }

  // 8e) Bulk "clear all flags" also records the cleared symbols in the
  //     Deleted symbols list.
  if (text.includes(CLEAR_ALL_DELETED_FIND)) {
    text = replaceAll(text, CLEAR_ALL_DELETED_FIND, CLEAR_ALL_DELETED_REPL);
    applied.push('clear-all-deleted');
  }

  // 8f) Every custom-watchlist removal (context menu / move / row remove)
  //     records the removed symbols in the Deleted symbols list.
  if (text.includes(REMOVE_SYMBOLS_DELETED_FIND)) {
    text = replaceAll(text, REMOVE_SYMBOLS_DELETED_FIND, REMOVE_SYMBOLS_DELETED_REPL);
    applied.push('remove-symbols-deleted');
  }

  // 8d) Make the watchlist panel's list switcher list every non-empty colored
  //     list, independent of unreliably-persisted recents.
  if (text.includes(RECENT_COLORS_FIND) && text.includes(RECENT_COLORS_TAIL_FIND)) {
    text = replaceAll(text, RECENT_COLORS_FIND, RECENT_COLORS_REPL);
    text = replaceAll(text, RECENT_COLORS_TAIL_FIND, RECENT_COLORS_TAIL_REPL);
    applied.push('panel-lists-colored');
  }

  // 9) Unlock watchlist rows beyond index 30 (hidden quote values).
  if (text.includes(WL_FREE_LOCK_FIND)) {
    text = replaceAll(text, WL_FREE_LOCK_FIND, WL_FREE_LOCK_REPL);
    applied.push('watchlist-row-unlock');
  }

  // 10) Let free users add custom intervals (4m/7m) / seconds intervals.
  {
    const n = (text.match(INTERVAL_ADD_GATE_RE) || []).length;
    if (n) {
      text = text.replace(INTERVAL_ADD_GATE_RE, INTERVAL_ADD_GATE_REPL);
      applied.push('custom-interval-add x' + n);
    }
  }

  // 11) Hide the end-of-series "upgrade your plan" banner.
  if (text.includes(END_OF_SERIES_FIND)) {
    text = replaceAll(text, END_OF_SERIES_FIND, END_OF_SERIES_REPL);
    applied.push('end-of-series-banner-hidden');
  }
  if (text.includes(END_OF_SERIES_DOM_FIND)) {
    text = replaceAll(text, END_OF_SERIES_DOM_FIND, END_OF_SERIES_DOM_REPL);
    applied.push('end-of-series-banner-dom-hidden');
  }

  // 12) Latency ping -> plain HTTP (the local feed proxy is not TLS).
  if (text.includes(PING_PROTOCOL_FIND)) {
    text = replaceAll(text, PING_PROTOCOL_FIND, PING_PROTOCOL_REPL);
    applied.push('ws-ping-http');
  }

  // 13) Economic-calendar client: give its relative URL a base so `new URL`
  //     does not throw (see EVENTS_URL_* above).
  if (text.includes(EVENTS_URL_FIND)) {
    text = replaceAll(text, EVENTS_URL_FIND, EVENTS_URL_REPL);
    applied.push('chart-events-url-base');
  }

  // 13b) Screener facade API builder: same Invalid URL class as above. The
  //      facade host is root-relative, so the one-arg `new URL` throws and the
  //      Screeners panel renders empty. Add the page origin as base.
  for (const [find, repl] of FACADE_URL_PAIRS) {
    if (text.includes(find)) {
      text = replaceAll(text, find, repl);
      applied.push('screener-facade-url-base');
    }
  }

  // 14) Don't auto-restore the unloadable built-in screener side panel.
  if (text.includes(SIDE_PANEL_FIND)) {
    text = replaceAll(text, SIDE_PANEL_FIND, SIDE_PANEL_REPL);
    applied.push('skip-screener-panel-restore');
  }

  // 15) Let "My scripts" load the saved-scripts list (see USER_SCRIPTS_* above).
  if (text.includes(USER_SCRIPTS_FIND)) {
    text = replaceAll(text, USER_SCRIPTS_FIND, USER_SCRIPTS_REPL);
    applied.push('user-scripts-ungated');
  }

  // 16) Drop the "Pine version N is outdated" warning (see PINE_OUTDATED_*).
  if (text.includes(PINE_OUTDATED_FIND)) {
    text = replaceAll(text, PINE_OUTDATED_FIND, PINE_OUTDATED_REPL);
    applied.push('pine-version-outdated-off');
  }

  // 17) Delete the unserved right-rail Products/Social entries (see MENU_*).
  if (MENU_REMOVE_NAMES.some((s) => text.includes('name:"' + s + '"'))) {
    const r = removeMenuEntries(text);
    if (r.removed) {
      text = r.text;
      applied.push('sidebar-menu-entries-removed x' + r.removed);
    }
  }

  return { text, applied };
}

// The interval menu decides whether arbitrary resolutions are valid via
// `isFeaturesetEnabled("custom_resolutions")`. Featuresets are off by default
// and only turn on if listed in `__initialEnabledFeaturesets`, so prepend ours
// to that bootstrap array in the page HTML. `seconds_resolution` unlocks the
// standard seconds intervals (1s/5s/...). `hide_loading_screen_on_series_error`
// makes the loading overlay hide when a series is refused (e.g. an unservable
// seconds interval), so a rejected interval falls back instead of wedging the
// chart behind a permanent loading screen.
const HTML_FEATURESET_FIND = 'window.__initialEnabledFeaturesets =';
const HTML_FEATURESET_EXTRA =
  '["custom_resolutions","seconds_resolution","hide_loading_screen_on_series_error"]';
const HTML_FEATURESET_REPL =
  'window.__initialEnabledFeaturesets=(window.__initialEnabledFeaturesets||[]).concat(' +
  HTML_FEATURESET_EXTRA +
  ');\n\t\twindow.__initialEnabledFeaturesets =';

// Plan-only window.user stub: a signed-in local session on a top-tier plan,
// with the subscriber-status declaration already made (non_pro) so the app's
// on-load declaration/upgrade flows consider it settled. The only fields that
// look like identity are fake local tokens ("local") — no upstream id, avatar
// or account name ever appears; the local backend derives the resource owner
// from the request (cookie/session), never from the page. The fake id exists
// because the alerts session hard-requires window.user.id to be non-null
// (alerts-session: `if (!window.is_authenticated || !window.user.id) return
// null`) — without it the alerts log never fetches and the alert editor aborts
// silently. Serving the top tier removes plan gating product-wide (no paywalls,
// no over-limit locks, no upgrade offers), matching the no-plan-limit backend.
const LOCAL_USER_STUB = '{"is_pro": true, "pro_plan": "pro_premium_expert", "declared_status": "non_pro", "id": "local", "username": "local", "private_channel": "local"}';

// Service base URLs that the page writes into initData/globals without a
// trailing slash (so serve.js's rewrite() does not convert them). Pointing them
// at the mirror makes the captured responses load locally instead of failing
// cross-origin. Applied to HTML only.
const HTML_SERVICE_URLS = [
  ['window.initData.priceAlertsFacadeClientUrl = "https://pricealerts.tradingview.com"',
   'window.initData.priceAlertsFacadeClientUrl = "/pricealerts.tradingview.com"',
   'local-url:pricealerts'],
  ['window.NEWS_MEDIATOR_URL = "https://news-mediator.tradingview.com"',
   'window.NEWS_MEDIATOR_URL = "' + LOCAL_ORIGIN + '/news-mediator.tradingview.com"',
   'local-url:news-mediator'],
  // Paper-trading API base. The page builds `competitions` and account paths from
  // it, and every one is cross-origin, so an offline mirror answers nothing but
  // CORS errors. Local routing lets serve.js answer them (no contest backend:
  // the competitions list is empty).
  ["'free': 'https://papertrading-free.tradingview.com'",
   "'free': '" + LOCAL_ORIGIN + "/papertrading-free.tradingview.com'",
   'local-url:papertrading-free'],
  ["'pro': 'https://papertrading.tradingview.com'",
   "'pro': '" + LOCAL_ORIGIN + "/papertrading.tradingview.com'",
   'local-url:papertrading'],
  // Alert and order presets are stored in TradingView's crud-storage. Point it
  // local: there is no offline account store, and the preset list reads empty
  // (see serve.js's crud-storage route). Nothing is removed: when a real backend
  // exists this entry is the only thing to drop.
  ["'CRUD_STORAGE_URL': 'https://crud-storage.tradingview.com'",
   "'CRUD_STORAGE_URL': '" + LOCAL_ORIGIN + "/crud-storage.tradingview.com'",
   'local-url:crud-storage'],
  // Options analytics hosts. The symbol-details options widgets fetch IV and
  // volatility data from them; nothing was captured and there is no offline
  // options backend, so the cross-origin fetches only produce CORS errors.
  // Routing them local lets serve.js answer them (see the options route).
  ['window.OPTIONS_CHARTING_HOST = "https://options-charting.tradingview.com"',
   'window.OPTIONS_CHARTING_HOST = "' + LOCAL_ORIGIN + '/options-charting.tradingview.com"',
   'local-url:options-charting'],
  ['window.OPTIONS_STORAGE_HOST = "https://options-storage.tradingview.com"',
   'window.OPTIONS_STORAGE_HOST = "' + LOCAL_ORIGIN + '/options-storage.tradingview.com"',
   'local-url:options-storage'],
  ['window.OPTIONS_SPREAD_EXPLORER_HOST = "https://options-spread-explorer.tradingview.com"',
   'window.OPTIONS_SPREAD_EXPLORER_HOST = "' + LOCAL_ORIGIN + '/options-spread-explorer.tradingview.com"',
   'local-url:options-spread-explorer'],
];

function applyHtmlPatches(text) {
  const applied = [];

  // ---------------------------------------------------------- upgrade offers
  // The captured page bakes an upgrade offer into initData
  // (`window.initData.offerButtonInfo = {"offer_type":"main",...,"title":"Upgrade",
  // "href":"/pricing/?..."}`). The header toolbar turns any non-empty offer
  // object into blinking "Upgrade" pills (module 98554 createUpgradeButton /
  // isUpgradeOfferAvailable) — visible upsells that must not exist for any user.
  // Emptying the object makes isUpgradeOfferAvailable() return false, so no
  // upgrade pill is ever created. The runtime refetch of the same offer is
  // answered empty by serve.js's /pro-plans/offers/button/ route.
  {
    const re = /window\.initData\.offerButtonInfo\s*=\s*\{[^}]*\};?/;
    if (re.test(text)) {
      text = text.replace(re, 'window.initData.offerButtonInfo = {};');
      applied.push('upgrade-offer-stripped');
    }
  }

  // ---------------------------------------------------------------- identity
  // The page carries no credential of any kind: the captured account object
  // (JWT, username, id, avatar) is stubbed away. `var is_authenticated = true`
  // is KEPT — it is a plain boolean, not identity. The app gates the saved-
  // layout list on it (module 29098 _canLoadCharts and the charting library's
  // refreshChartList return [] and never fetch /my-charts/ without it): the
  // local session IS signed in to the local backend.
  // `var user` keeps every window.user read safe without carrying identity:
  // only plan flags survive (the local backend has no plan limits), the real
  // id/username/avatar never pass through.
  // Layout meta carries the publisher username in initData.metaInfo.
  text = replaceAll(text, 'username: "Ahmed_3"', 'username: ""');
  // The /chart-token/ prefetch hint carries user_id — an identity surface in
  // the page; the token itself is answered locally, so the prefetch is dropped.
  {
    const re = /<link rel="prefetch" href="\/chart-token\/\?[^"]*"[^>]*>\s*/g;
    if (re.test(text)) { text = text.replace(re, ''); applied.push('identity:chart-token-prefetch-removed'); }
  }
  {
    const key = 'var user = {';
    const i = text.indexOf(key);
    if (i !== -1) {
      let depth = 0, e = i + key.length - 1; // positioned at the '{'
      for (; e < text.length; e++) {
        if (text[e] === '{') depth++;
        else if (text[e] === '}') { depth--; if (depth === 0) break; }
      }
      if (depth === 0) text = text.slice(0, i) + 'var user = ' + LOCAL_USER_STUB + ';' + text.slice(e + 1);
      applied.push('identity:user-stubbed');
    }
  }

  // ---------------------------------------------------------------- trackers
  // Snowplow is disabled at its config source (initData.snowplowSettings);
  // the tracker hook checks `enabled` and never boots.
  {
    const m = text.match(/postPath: '\/com\.tradingview\/track',\s*\},\s*enabled: true,/);
    if (m) {
      text = text.replace(m[0], m[0].replace('enabled: true', 'enabled: false'));
      applied.push('snowplow-disabled');
    }
  }

  // ---------------------------------------------------------------- non-data hosts
  // The notifications preconnects (news channel and the cloud chart-sync
  // subscribe) are removed. Bundle 97554 builds its chart sync URL from the
  // chart-storage-notifications link, so removing the link stops the watchdog
  // at the source instead of sending it upstream.
  {
    const re = /<link rel="preconnect (?:news-streaming-url|chart-storage-notifications)"[^>]*>\s*/g;
    const n = (text.match(re) || []).length;
    if (n) { text = text.replace(re, ''); applied.push('notifications-links-removed x' + n); }
  }

  // ---------------------------------------------------------------- engine mount
  // The app's own chart still sends create_study for studies; the local engine
  // binds the socket before any bundle runs, swallows mapped studies, computes
  // them with the terminal's engine worker, and feeds real frames back into
  // the app — the feed only ever carries data (bars).
  if (text.includes('<head>') && !text.includes('id="app-local-engine"')) {
    text = text.replace(
      '<head>',
      '<head>' +
      '<script id="local-identity-clean">' +
      'try{document.cookie="_sp_id.dc78=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/";' +
      'document.cookie="_sp_ses.dc78=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/";}catch(e){}</script>' +
      '<script id="app-local-engine" src="/app-local/app-local-engine.js"></script>'
    );
    applied.push('engine-mount');
  }

  if (text.includes(HTML_FEATURESET_FIND) && !text.includes(HTML_FEATURESET_EXTRA)) {
    // Only the first assignment is prefixed; its own `.concat(...)` then keeps
    // our additions ahead of the server-provided ones.
    text = text.replace(HTML_FEATURESET_FIND, HTML_FEATURESET_REPL);
    applied.push('featuresets:custom_resolutions,seconds_resolution,hide_loading_screen_on_series_error');
  }
  // The data-feed client is also inlined in the page; fix its latency ping URL
  // (see PING_PROTOCOL_* in applyJsPatches) so it hits the HTTP proxy.
  if (text.includes(PING_PROTOCOL_FIND)) {
    text = replaceAll(text, PING_PROTOCOL_FIND, PING_PROTOCOL_REPL);
    applied.push('ws-ping-http(inline)');
  }
  // Local UI clean-up: drop upgrade CTAs and the calendar tool button.
  if (text.includes('</head>') && !text.includes('id="local-ui-css"')) {
    text = text.replace(
      '</head>',
      '<style id="local-ui-css">' +
        '[data-name="calendar-dialog-button"],[class*="desktopUpgrade-"]{display:none!important}' +
        '</style></head>'
    );
    applied.push('local-ui-css');
  }
  // Local renderer for the three server-gated chart styles (volume footprint,
  // TPO, session volume profile). The free feed refuses those studies, so we
  // draw an approximate version from the real OHLCV bars instead.
  if (text.includes('</body>') && !text.includes('id="tv-style-overlay"')) {
    text = text.replace(
      '</body>',
      '<script id="tv-style-overlay" src="/www.tradingview.com/style-overlay.js"></script></body>'
    );
    applied.push('style-overlay');
  }
  // Route built-in "STD;" indicators in the dialog to their native
  // "@tv-basicstudies" equivalents, which the free account can run.
  if (text.includes('</body>') && !text.includes('id="tv-native-builtin-bridge"')) {
    text = text.replace(
      '</body>',
      '<script id="tv-native-builtin-bridge" src="/www.tradingview.com/native-builtin-bridge.js"></script></body>'
    );
    applied.push('native-builtin-bridge');
  }
  // Replace the account menu's "Dark theme" switch with a Dark / Light /
  // Purple dropdown and supply the purple palette. See theme-selector.js.
  if (text.includes('</body>') && !text.includes('id="tv-theme-selector"')) {
    text = text.replace(
      '</body>',
      '<script id="tv-theme-selector" src="/www.tradingview.com/theme-selector.js"></script></body>'
    );
    applied.push('theme-selector');
  }
  // Hide the idea-publishing UI (Publish idea / Record video idea / Speak your
  // mind). Its editor connects to ideas.tradingview.com and
  // video-ideas.tradingview.com, neither captured, so it only hangs on
  // "Connecting..." forever. See hide-publish.js.
  if (text.includes('</body>') && !text.includes('id="tv-hide-publish"')) {
    text = text.replace(
      '</body>',
      '<script id="tv-hide-publish" src="/www.tradingview.com/hide-publish.js"></script></body>'
    );
    applied.push('hide-publish');
  }
  // Point cross-origin service base URLs at the local mirror so the captured
  // responses are used instead of failing with CORS/network errors. These are
  // written without a trailing slash, so serve.js's rewrite() leaves them be.
  for (const [find, repl, tag] of HTML_SERVICE_URLS) {
    if (text.includes(find)) {
      text = replaceAll(text, find, repl);
      applied.push(tag);
    }
  }
  // The scanner host env (right-panel symbol details) resolves locally too —
  // absolute origin: some consumers build URLs with the one-arg URL ctor.
  text = replaceAll(
    text,
    'window.SCREENER_HOST = "https://scanner.tradingview.com"',
    'window.SCREENER_HOST = "' + LOCAL_ORIGIN + '/scanner.tradingview.com"'
  );
  // The news realtime channel is a data feed and routes through the local
  // socket proxy; the earnings calendar shares the (captured) scanner host.
  if (text.includes(NEWS_STREAM_FIND)) {
    text = replaceAll(text, NEWS_STREAM_FIND, NEWS_STREAM_REPL);
    applied.push('news-stream-local-ws');
  }
  if (text.includes(EARNINGS_CAL_FIND)) {
    text = replaceAll(text, EARNINGS_CAL_FIND, EARNINGS_CAL_REPL);
    applied.push('earnings-calendar-local');
  }
  // Pasted chart images are account data. Point the client's trusted image
  // domain at the app itself, so every image URL resolves to this server and
  // is served from cloud.db (`blobs`) rather than the public CDN.
  {
    const IMG_FIND = 'window.AWS_BBS3_DOMAIN = "https://tradingview-user-uploads.b-cdn.net"';
    const n = (text.match(/window\.AWS_BBS3_DOMAIN = "https:\/\/tradingview-user-uploads\.b-cdn\.net"/g) || []).length;
    if (n) {
      text = replaceAll(text, IMG_FIND, 'window.AWS_BBS3_DOMAIN = location.origin');
      applied.push('image-domain-local x' + n);
    }
  }
  return { text, applied };
}

module.exports = { applyJsPatches, applyHtmlPatches };