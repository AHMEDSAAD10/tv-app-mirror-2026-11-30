# TradingView mirror — data-source-only build (`tv-app-mirror-dataonly`)

This folder is a **data-source-only** variant of the mirrored TradingView app:

- **One socket, one purpose.** The chart connects through the local `wsproxy.js`
  (one upstream re-originated socket like the extracted charting library uses).
  It carries **bars/data only** — study work is never asked of the feed.
- **Zero token / account machinery.** No token constants, no token splicing, no
  cookie forwarding, no auth rewriting anywhere in our code. The served page
  carries no credential at all (`is_authenticated` line deleted, the embedded
  account object stubbed to `var user = {}`, layout username blanked,
  chart-token prefetch dropped). The feed session uses the app's own bundled
  protocol constant — everything on the wire is their code, their wire.
- **Studies computed in-page.** `app-local/app-local-engine.js` is injected
  before the app bundles. It binds the chart's own socket, intercepts
  `create_study` for mapped built-ins, computes them with the terminal's
  engine worker (`chartapi-local-backend.worker.*.js`), and feeds the results
  back in the exact server wire format. The app UI is unchanged; the local
  engine currently loads 115 studies, 76 wire-name mappings.
- **No gates, no walls, no tracking.** Every plan/paywall/regwall/ad family is
  neutralized at its decision point in `patches.js` (serve-time find/replace).
  Nothing is ever asked of a plan, and no request ever leaves `127.0.0.1`.

## 1. Start the two servers

```powershell
cd "C:\Users\Trading\Documents\Default Project\_captures\tv-app-mirror-dataonly"
$env:PORT='8288'; $env:WS_PROXY='127.0.0.1:8290'; node serve.js
$env:PORT='8290'; node wsproxy.js
```

- `serve.js` (port **8288**) serves the mirror, applies `patches.js` at serve
  time, and points the feed at the local proxy:
  `window.WEBSOCKET_HOST`, `window.WEBSOCKET_PRO_HOST` and
  `window.WEBSOCKET_HOST_FOR_DEEP_BACKTESTING` -> `127.0.0.1:8290`,
  `window.PUSHSTREAM_URL -> ws://127.0.0.1:8290`. (The pro/deep-backtest hosts
  must be rewritten too: the stubbed account is top-tier, so the client picks
  the pro host — leaving it unrewritten caused a reconnect storm and laggy
  symbol/timeframe changes.)
- `wsproxy.js` (port **8290**) re-originates the socket upstream
  (`/message-pipe*` -> pushstream host, everything else -> data host) and adds
  no cookies or credentials of our own.

`serve.js` caches `patches.js` at boot — **restart it after editing `patches.js`**.
`wsproxy.js` only needs a restart if `wsproxy.js` itself changes.

## 2. Open

```
http://127.0.0.1:8288/www.tradingview.com/chart/j3mUKCaZ/
```

## Decision points neutralized (all in `patches.js`)

| Family | Decision point | Neutralization |
| --- | --- | --- |
| Feature flags (~1,215 call sites / 272 bundles) | flag module 604122 (69484 bundle) | `isFeatureEnabled` always `true` |
| Coach marks / hints ("Got it", "Try now") | settings flush + hint getter | `disable_save_settings` forced `false` so dismissals POST to `/savesettings/`; `serve.js` injects persisted `hint.*` / `warning.noSubsc_*` as `window.__LOCAL_SETTINGS__`, which the settings getter falls back to (dismissals stick across tabs) |
| Chart-api entitlements | module in 66286 | enabled always `true`, limit `999999` |
| Study counter / max-plan check | `isMaxPlan` in 19553 | always `true` |
| Study errors / paywall dicts | module 73728 in 19553 | refusal behaviour removed; neutral text only |
| Paywall dialogs | `openPaywall` wrappers, `openWall("paywall")` | no-op; paywall kind force-intercepted |
| Regwall (`runOrSignInWithWall`, 6 bundle copies) | module 359487 (name-agnostic regex) | always runs the action, never shows a wall |
| A/B "hard registration popup" (`go-register-dialog`) | trigger + evercookie read | trigger deleted (it also **forbade the data socket** until sign-in) |
| Marketing pixels (facebook / twitter / cm360 / GA) | module 832454 | all gates return `false`, `createImage` returns `null` |
| Scanner / earnings hosts (11 bundles + page env) | runtime URL builders | absolute local origin `http://127.0.0.1:8288/scanner.tradingview.com` (one-arg URL ctor needs absolute) |
| Google sign-in script | 2 bundles | loads local no-op shim `/local-gsi.js` |
| News realtime channel | page env | `ws://127.0.0.1:8290/news/channel` (routes through the data proxy like any feed) |
| Identity surfaces | served HTML | see "Zero token" above; Snowplow disabled at its config, its cookies cleared on load |
| Notifications/chart-sync subscribe | `<link>` preconnects removed at source | watchdog never starts |

The account chip area stays generic/icon-only by design; all other chrome and
UI is untouched.

## Community / published Pine scripts (Trending, Top, Editors' picks, search)

Adding a **published** script (the `PUB;<hash>` community scripts) now renders
on the chart, including the old **Pine v4** ones. The flow:

- The dialog's listing tabs (`/pubscripts-library/`), the search dialog
  (`/pubscripts-suggest-json/`) and the per-script detail call are re-originated
  to the public TradingView host (no auth, no account) in `serve.js`.
- `pine-pub.js` fetches the script's public source once
  (`pine-facade/get/PUB;<hash>/<ver>`), caches it, and — for legacy scripts —
  normalizes **v1–v4 to v5** with `pine-v4.js`, then compiles the study
  `metaInfo` with PineTS (`pine-local.buildMetainfo`). `serve.js` serves that
  metaInfo for `translate/PUB;<hash>/<ver>`, `true` for `is_auth_to_get`, and the
  normalized v5 source at `/app-local/pinets/src/PUB;<hash>.pine`.
- `app-local/app-local-engine.js` registers the study on demand
  (`ensurePinePub`) exactly like a locally-saved `USER;` script, resolves it in
  `resolveStdStudy`, and the PineTS worker computes it — no page reload needed,
  and it re-registers automatically when the layout is reopened.

`pine-v4.js` is a dependency-free v4→v5 rewriter: `//@version=4`→`5`,
`study(`→`indicator(`, `security(`→`request.security(`, `heikinashi(`→
`ticker.heikinashi(`, `tickerid`→`syminfo.tickerid`, `iff(...)`→ternary,
`lookahead=false/true`→`barmerge.lookahead_off/on`, bare built-ins namespaced
(`atr`→`ta.atr`, `max`→`math.max`, `crossover`→`ta.crossover`, …), bare colours
(`green`→`color.green`), typed inputs (`input(x, type=integer, minval=…)`→
`input.int(…)`, and the positional `input.integer` form), `interval`→
`timeframe.period`, bare `haOpen/haHigh/haLow/haClose` synthesized from the HA
ticker, and reserved `range` renamed. Verified against a sample of real
community v4 scripts: **16/17 compile and run**.

Scripts that **`import` a library** work too: the metainfo compiler resolves
imports from the public host (mirroring the build-time emitter and the chart
worker) and normalizes legacy (v4) libraries to v5, so their inputs/plots match
what the worker computes. Verified live with `Machine Learning: Lorentzian
Classification` (imports `jdehorty/MLExtensions`), which renders
(`kind:"done"`, 1200 points).

Colours are normalized before they reach the chart: PineTS emits alpha colours
as 8-digit `#RRGGBBAA`, which the chart's colour parser rejects (spamming
`Passed color string does not match any of the known color representations`
and dropping the colour). `pine-local.toClientColor` / `deepColorFix` rewrite
them to `rgba(r, g, b, a)` in both `buildMetainfo` and `buildPineMetaInfo`, so
the metainfo the chart receives is always parseable. Verified: a fresh load with
all three PUB studies logs **zero** colour errors.

Scripts whose source is **protected/private** (upstream `401`) have no source to
compute from and cannot render; they answer `is_auth_to_get=false` /
`translate {success:false}` quietly instead of hanging.

## Verification

- `node test-patches.js` — HTML identity/engine + core bundle rules
- `node test-mkt-wiring.js` — marketing module + HTML env rules
- `node test-regwall-all.js` — every regwall opener copy + A/B popup + scanner hosts
- `node test-leaks.js` — cross-bundle leak counters

Last live wire check (reload of the chart tab): **0 external hosts** (only
`127.0.0.1:8288` page/asset/symbol-search/scanner requests and `127.0.0.1:8290`
data sockets), no `Failed to construct 'URL'` errors, no `forbidConnection`,
`studies=115` ready with Volume/EMA computed in-page (`points=237` each).

## Honest remainder

- Unmapped studies are still answered by the server feed but render with the
  neutral error text (never paywall UI): `Dividends@tv-basicstudies-283`,
  `Splits@tv-basicstudies-283`, `Earnings@tv-basicstudies-283`,
  `BarSetContinuousRollDates@tv-corestudies-51`. Map more of them in
  `app-local/study-map.json` as needed. (User Pine scripts and community
  `PUB;` scripts are computed in-page by PineTS and are no longer in this list.)
- Non-captured env hosts (portfolio, plaid, econ-indicators, tv-partners) will
  404 locally if some panel probes them — nothing leaves the machine.
- Data remains the feed's anonymous/delayed entitlement; server-side things
  that never live in the client (real exchange entitlements) are not
  claimed or faked here.
