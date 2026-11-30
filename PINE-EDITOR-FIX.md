# Pine Editor fix — `tv-app-mirror-dataonly`

## Symptom
Clicking the Pine Editor button opened an endless loading screen. `.monaco-editor`
never mounted; the app stayed on the spinner forever.

## Root cause (build mismatch)
The mirror is a **captured older build**:

| | mirror (served) | live site (today) |
|---|---|---|
| webpack runtime | `runtime.d460c5150aac666865fc.js` | `runtime.263e0b9da5ccc5d05984.js` |

The Pine Editor is Monaco + a language-server worker. The mirror's runtime asked for
chunk filenames that **no longer exist upstream** (404), so Monaco never booted:

- 6 Monaco service chunks (referenced by the Pine integration chunk `67011.*`):
  `monaco.language.services`, `monaco.language.client`, `monaco.model.service`,
  `monaco.keybinding.service`, `monaco.vscode.language.client`,
  `monaco.configuration.service`
- the Monaco locale chunk `35000.*`
- the two web workers: `editor.worker.*` (Monaco editor worker) and
  `lsp.worker.*` (Pine language server)
- the workers' own lazy chunk deps (locale/`en.*` and numeric chunks)

Filenames are content-hashed, so a **newer** live file cannot be served under an
**older** name — the hashes differ per build. The fix is therefore: recover the
exact old-build files where they still exist, and for the two workers substitute
the current build's **self-contained** bundles (they talk to the page only over
JSON-RPC `postMessage`, so they are drop-in across builds).

## Fix applied (all build-time; nothing hand-edited)
Every file below is a **new filename** added to the served bundle store. No existing
file was overwritten. Nothing was spliced; no tokens/cookies/auth are involved.

Store: `static.tradingview.com/static/bundles/`

### A. Recovered from the Internet Archive (exact old build)
Snapshot `20261017072241` (and `...40` for `35000`), fetched via
`https://web.archive.org/web/<ts>id_/https://static.tradingview.com/static/bundles/<file>`:

| file | bytes on disk | module id(s) |
|---|---|---|
| `monaco.language.services.85159bcbe10655db71b1.js` | 13280 | 116149 |
| `monaco.language.client.509f4cfe684eef2574a6.js` | 532 | 920850 |
| `monaco.model.service.8267a15951410778beda.js` | 5358 | 116149 |
| `monaco.keybinding.service.dad8b7f14d9227c12fee.js` | 140979 | 261854 |
| `monaco.vscode.language.client.3a846eb58b3f0fe700ce.js` | 1765 | 940647 |
| `monaco.configuration.service.aa687eeea6a5dabb26bc.js` | 125673 | 704101 |
| `35000.8d32d6336a1d72abdcb3.js` | 14173 | 735e3 |

The module ids match exactly what the mirror's Pine chunk `67011.*` requests
(`191122/704101/261854/116149/920850/940647`).

### B. Current-build workers, installed under the OLD filenames
The live runtime resolves the same worker ids to new hashes:

| mirror asks for | live equivalent (content) |
|---|---|
| `editor.worker.6b70fe8ba74fd36eb8f0.js` | `editor.worker.91051dc39dae6db61da5.js` |
| `lsp.worker.2680a852f054b75094a4.js` | `lsp.worker.d2b27dd6ae1b8cef8fa2.js` |

Both are self-contained IIFE webpack bundles (own module table, own
`webpackChunktradingview` in worker scope). They communicate only via
`postMessage`, so serving the current content under the old name is safe: the main
thread asks the old name, the live worker asks new names — different hash maps, no
conflict.

Neither worker was ever archived (`web.archive.org` has only a 2023 `lsp.worker`).

### C. Worker lazy deps, fetched live under the requested names
`lsp.worker`'s own `_.u` map + entry deps `[33673,64508,1428,55353,57878]` were
extracted and every referenced chunk was downloaded from the live CDN:

`en.8631.5a7ff987fef52b56b50e.js` (the LSP's own locale pack — see below),
`en.33673.ba6bd7ef87623aca323d.js`, `en.41280.e2a0384c9e88f1dd1d95.js`,
`en.67754.c945aee89ee15954ce06.js`, `en.26771.c1666b65de993d00061a.js`,
`en.5589.83078eee6a83e1b4bc56.js`, `86217.67c123d09b0ffe1afb49.js`,
`en.66605.d6997041730023223c66.js`, `en.1576.6bf37fdce166bb681906.js`,
`68136.5b3b56f0959a253bb4d9.js`, `en.61521.c037b6f1ae918e5eede3.js`,
`11967.d8135d481e7966e6e4de.js`, `44856.db607c78b366e98c785b.js`,
`97260.de0a6871d99b90500dbf.js`, `64508.bea39ae7bd2f15e1ec19.js`,
`1428.b6a61ce05f9e263eefa9.js`, `55353.e52b8c6de21cb51be74b.js`,
`57878.e29a7dbb128770dcf172.js`

Total added this session: **26 files** in the bundle store.

## Repro scripts (in this folder)
- `fetch-archived-bundles.mjs` — downloads the 6 old Monaco chunks from the Wayback
  snapshot; verifies module ids after download.
- `fetch-live-chunks.mjs <listfile>` — downloads a newline-separated filename list
  from the live CDN into the bundle store.
- `tmp-worker-deps.mjs` — parses the workers' `.e(<id>)` calls and resolves live
  filenames from the live runtime.
- `tmp-worker-u.mjs` — extracts the `lsp.worker` own `_.u` name map + entry deps and
  lists which are missing locally.

## Verification (in the mirror, tab `...?fresh=5`)
```
loadingScreen elements: 2, both 0x0 / offsetParent null (hidden)
.monaco-editor visible: rect [36,110,559,537]; 2 editor instances; 7 .view-line
content:
  // This Pine Script® code is subject to the terms of the Mozilla Public License 2.0 ...
  //@version=6
  indicator("My script")
  plot(close)
title: "Pine Editor"
status bar: "Line 7, Col 1  Pine Script® v6"
Save / Publish buttons present
```
Console: no worker/LSP errors. Only remaining Pine-related log is
`Fetch:/pine-script-docs/last-update-time.json Status 404` (cosmetic).
Chart still fine: `[local-engine] engine ready studies=277 pine=162`.

## Known limits / not fixed
- `en.8631.c9342d065e0f10ead4b9.js` — 404 live (default-language branch); not
  needed for the v6 editor path. Loaded only if requested; it is not.
- `En.33673` etc. were required; all present.
- Monaco ignores synthetic `input`/`execCommand('insertText')` (trusted input only)
  and `window.monaco` is not exposed, so typing cannot be verified by automation.
  The editor is mounted, focusable (its `textarea.inputarea` takes focus), and the
  language server is connected.
- `/pine-script-docs/last-update-time.json` 404 is non-blocking.
