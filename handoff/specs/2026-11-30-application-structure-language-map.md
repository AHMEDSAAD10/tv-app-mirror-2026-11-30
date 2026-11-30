# Application structure and language mapping

Date: 2026-11-30
Source: `_snapshots/tv-app-mirror-copy-2026-11-30` (measured, not estimated)

## 1. What the application is made of

Measured inventory. Line counts are our own source only; the TradingView vendor
bundles are counted separately because they are not ours and have no readable
source.

| # | Layer | Files | Lines | What it does |
|---|-------|-------|-------|--------------|
| 1 | WebSocket transport + TradingView wire protocol | `wsproxy.js` | 624 | Accepts the chart socket, relays to `data.tradingview.com`, owns `replay_*` messages |
| 2 | Data engine | `tv-agg.js`, `app-local/data/*`, `store.js` | 2,951 | Bar store write-through, timeframe folding, replay cursor/step/tf, swallow logic |
| 3 | Feeds | `inv-feed.js`, `inv-provider.js`, `app-local/feeds/*` | 981 | investing.com candles + live poll, open interest, TV feed adapter |
| 4 | HTTP application server | `serve.js`, `patches.js`, `symbols-api.js` | 4,659 | Static files, TradingView endpoint emulation, symbol search, uploads, snapshots, chart storage |
| 5 | Cloud data + auth | `app-local/api/index.js`, `app-local/auth.js`, `app-local/db/*` | 992 | signup/login/sessions, resources, scripts, drawings, blobs, bars, study cache |
| 6 | Browser app shell | `app-local/app-local-engine.js`, `www.tradingview.com/*.js` | 3,466 | Layout boot, theme, native bridge, publish hiding, overlays |
| 7 | Pine engine | `pine-engine/src/*` | 10,625 | Lexer, parser, compiler, runtime, TA library, strategy, matrix, stdlib |
| 8 | Pine engine browser builds | `app-local/pinets/*` | 14,207 | Bundled engine + worker glue for the browser |
| 9 | Chart UI | `terminal/charting_library/*`, `static.tradingview.com/*` | 92 MB | Panes, scales, crosshair, 300+ drawing tools, indicators, replay toolbar |
| 10 | Tests | `test-*.js` | 3,060 | Data engine, pine swap, inv feed, auth, alerts, leaks, patches |

Total our own source: about 27,000 lines. Vendor chart: 92 MB, closed and
minified.

## 2. The bones: interfaces between layers

These are the contracts a rewrite must reproduce. Everything else is
implementation detail.

```
browser chart  --WebSocket-->  [1 transport]  --WebSocket-->  upstream feed
     |                              |
     |                              +--replay_* -->  [2 data engine] <--> SQLite
     |
     +--HTTP GET/POST--> [4 app server] --> static, emulated TV endpoints,
                                           symbol search, uploads
     |
     +--HTTP /api/cloud/v1/*--> [5 cloud API] --> SQLite (users, sessions,
                                                   resources, scripts, drawings)
browser worker --postMessage--> [8 pine build] --> [7 pine engine]
```

Wire protocol the chart actually speaks (from the captured feed):
`resolve_symbol`, `create_series`, `modify_series`, `remove_series`,
`request_more_data`, `timescale_update`, `du`, `series_loading`,
`series_completed`, `study_*`, and the replay family `replay_create_session`,
`replay_get_depth`, `replay_add_series`, `replay_reset`, `replay_step`,
`replay_stop`, `replay_delete_session`.

Database tables: `users`, `sessions`, `resources`, `scripts`, `script_versions`,
`drawings`, `blobs`, `bars`, `bar_meta`, `study_cache`, `schema_meta`.

## 3. Language verdict per layer

Evidence rows are dated 2026 sources: HttpArena/TechEmpower composites,
Rust-vs-JS WebAssembly writeups, MoonBit 1.0 release notes, ReScript/Gleam/Elm
comparisons, canvas/WASM rendering benchmarks.

| # | Layer | Requirement | Best fit | Why |
|---|-------|-------------|----------|-----|
| 1 | Transport | Thousands of concurrent sockets, lowest tail latency | **Rust** (tokio-tungstenite), Go equal in practice, C# close | Rust leads on memory stability under saturation; Go degrades first under heavy load; all three beat Node by 4x on raw throughput |
| 2 | Data engine | Tight loops over 5,000-bar arrays, binary search cursor, folding | **Rust** (native + WASM, one source) | Measured today: 0.81 ms read, 4.13 ms fold in JS. Rust removes the GC pause and makes the same code run in the browser |
| 3 | Feeds | HTTP polling, JSON mapping, backfill | Rust or Go; Go simplest | No compute. Either is fine; keep it in the same language as layer 2 |
| 4 | App server | Static files, rewrites, endpoint emulation, uploads | Rust axum, Go net/http, C# ASP.NET | ASP.NET measured fastest at ~610k rps; Rust Actix ~320k, Go Fiber ~338k, all far above need |
| 5 | Cloud data + auth | SQLite now, Postgres later, sessions, cookies, hashing | Rust (rusqlite/sqlx + argon2), C# strong | Needs mature crypto and SQL crates. Rust and C# both excellent; Go acceptable |
| 6 | Browser shell | DOM, events, fetch, storage, theming | **TypeScript** or Leptos (Rust→WASM) or Rabbita (MoonBit) | Whatever the chart renderer is written in; DOM work is not CPU-bound |
| 7 | Pine engine | Parse + execute a language, per-bar compute, must run server and browser | **Rust** → native + WASM | Already 10.6k lines of JS. Rust gives one engine for both targets; MoonBit is promising but has no Pine/TA ecosystem |
| 8 | Chart UI | 60 fps canvas, 5,000+ candles, crosshair, 300 drawing tools | **TypeScript + WebGL** (or Rust+WASM core with a TS shell) | Draw calls are cheap from either language; WASM wins on per-frame math. WASM also skips JS parse cost (100 KB wasm loads faster than 100 KB JS) |
| 9 | Tests | Same as the layer under test | same language | No choice |

## 4. Candidate stacks, ranked

**S1. Rust core + TypeScript shell (recommended)**
`crates/core` (bars, folding, replay, pine runtime), `server` (axum + rusqlite +
tokio-tungstenite), `web` (TypeScript + WebGL chart, imports `core` as WASM).
One engine, two targets. Only the UI is not Rust, and the UI is where the
ecosystem matters most.

**S2. Rust everywhere (axum + Leptos)**
Strictly one language. Costs: Leptos ergonomics for canvas-heavy interaction,
`web-sys` bindings for every browser API, slower iteration. Real projects ship
this (Airbus uses Dioxus in production), so it is not a fantasy, just slower to
build.

**S3. MoonBit everywhere (Rabbita + moon-egui)**
Newest, fastest claims, 1.0 compiler stable, wasm-first with JS and native
backends. Real risk: no SQLite/WebSocket/WebGL maturity, small ecosystem,
fewer answers when blocked. A bet, not a schedule.

**S4. C# everywhere (ASP.NET + Blazor WASM)**
Fastest measured server tier and the largest library set. Costs: 1-2 MB WASM
payload, GC in the browser, awkward canvas interop for a chart.

**S5. TypeScript everywhere**
Fastest to build, best libraries, weakest on the compute core and the one thing
the user explicitly dislikes: it keeps the captured vendor bundle in place.

## 5. Honest effort

| Deliverable | Rough size |
|---|---|
| Data engine + replay in Rust, native + WASM | 2,500-3,500 lines |
| Transport + server + feeds | 2,000-3,000 lines |
| Cloud API, auth, schema | 1,500-2,000 lines |
| Pine-compatible engine in Rust | 10,000+ lines (largest single item) |
| Chart renderer (panes, scales, crosshair, drawings) | 15,000+ lines and the long pole |
| Indicators + drawing tools parity | library work, months |

Parity with today's feature set is a multi-month program in any language.
Order that reduces risk: data engine → transport → server → Pine engine →
chart renderer.

## 6. Licensing fact

`terminal/charting_library` and `static.tradingview.com` bundles are TradingView
licensed code, licensed per company for public web apps. Shipping them inside a
product published as one's own is a license breach. Code we write in Rust or
TypeScript carries no such constraint. This is an independent reason to own the
chart core rather than keep the bundle.