// app-local-engine.js — binds the app's chart to the LOCAL study engine.
//
// The app's chart asks TradingView's server for every indicator (create_study).
// This script, injected into the chart page BEFORE the app bundles, intercepts
// the app's own chart socket, computes the mapped built-in indicators with the
// same local engine the bundled "terminal" uses, and feeds the results back on
// the same socket in the exact server wire format. The app UI is untouched;
// the feed only carries data (bars) and never a study message.
//
// Nothing here talks about the terminal UI or the library widget: only the
// calculator (chartapi-local-backend.worker.*.js) is used.
(function () {
  'use strict';

  try {
    if (!/\/chart\//.test(location.pathname)) return;      // chart page only
    if (window.__APP_LOCAL_ENGINE__) return;
    window.__APP_LOCAL_ENGINE__ = true;

    var LOG = '[local-engine] ';
    function log() { try { console.log(LOG + Array.prototype.join.call(arguments, ' ')); } catch (e) {} }
    function warn() { try { console.warn(LOG + Array.prototype.join.call(arguments, ' ')); } catch (e) {} }

    var CFG = {
      // The shipped engine (kept pristine; we patch it in memory only).
      engineUrl: '/terminal/charting_library/bundles/chartapi-local-backend.worker.675427229ac409c2671e.js',
      studyMapUrl: '/app-local/study-map.json',
      // PineTS compute registry (see pinets-build/emit-app.mjs). One shared
      // PineTS browser bundle runs every Pine script in a dedicated worker;
      // registry.json only carries metainfo + the source slug, so there is no
      // per-script runtime to ship.
      pineRegistryUrl: '/app-local/pinets/registry.json',
      guardFrom: '_ensureRequestedTo(e){let t;',
      guardTo: '_ensureRequestedTo(e){e=Object.assign({},e,{countBack:Number.isFinite(e.countBack)?e.countBack:0});let t;',
    };

    // The feed session carries no credential from this repository: whatever the
    // wrapped socket sends in its own auth frame is TradingView's bundled
    // protocol constant (their code, their wire) — we add nothing.

    // ------------------------------------------------------------------ ~m~ codec
    var SEP = '~m~';
    function splitFrames(raw) {
      if (typeof raw !== 'string' || raw.substring(0, 3) !== SEP) return null;
      var out = [], e = raw;
      while (e.length >= 3 && e.substring(0, 3) === SEP) {
        e = e.substring(3);
        var j = 0;
        while (j < e.length && e.charAt(j) >= '0' && e.charAt(j) <= '9') j++;
        var len = Number(e.substring(0, j));
        e = e.substring(j);
        if (e.substring(0, 3) === SEP) e = e.substring(3);
        out.push(e.substring(0, len));
        e = e.substring(len);
      }
      if (e.length) out.push(e);
      return out;
    }
    function encodeFrame(body) { return SEP + body.length + SEP + body; }
    function encodeFrames(bodies) {
      var s = '';
      for (var i = 0; i < bodies.length; i++) s += encodeFrame(bodies[i]);
      return s;
    }

    // ------------------------------------------------------------------ state
    var studyMap = {};                 // wire code -> engine study id
    // Standard Pine built-ins that the app ships as compiled "STD;..." scripts
    // (sent opaque + encrypted, so they can't be identified on the wire) mapped
    // to the equivalent study in the local engine. The engine has no Pine
    // runtime, so these native twins are what actually get computed.
    var STD_TO_ENGINE = {
      // Moving averages
      'SMA': 'Moving Average@tv-basicstudies-1',
      'EMA': 'Moving Average Exponential@tv-basicstudies-1',
      'WMA': 'Moving Average Weighted@tv-basicstudies-1',
      'DEMA': 'Double Exponential Moving Average@tv-basicstudies-1',
      'TEMA': 'Triple EMA@tv-basicstudies-1',
      'Smoothed%1Moving%1Average': 'smoothed_moving_average@tv-basicstudies-1',
      'Hull%1MA': 'Hull MA@tv-basicstudies-1',
      'Arnaud%1Legoux%1Moving%1Average': 'Arnaud Legoux Moving Average@tv-basicstudies-1',
      'Least%1Squares%1Moving%1Average': 'Least Squares Moving Average@tv-basicstudies-1',
      'Kaufmans_Adaptive_Moving_Average': 'Moving Average Adaptive@tv-basicstudies-1',
      'McGinley%1Dynamic': 'mcginley_dynamic@tv-basicstudies-1',
      'MA%1Cross': 'MA Cross@tv-basicstudies-1',
      'MA%Ribbon': 'Guppy Multiple Moving Average@tv-basicstudies-1',
      // Trend / momentum
      'Accumulation_Distribution': 'Accumulation/Distribution@tv-basicstudies-1',
      'Advance%1Decline%1Line': 'Advance/Decline@tv-basicstudies-1',
      'Advance%1Decline%1Ratio': 'Advance/Decline@tv-basicstudies-1',
      'Aroon': 'Aroon@tv-basicstudies-1',
      'Average%1Directional%1Index': 'average_directional_Index@tv-basicstudies-1',
      'DMI': 'Directional Movement Index@tv-basicstudies-1',
      'Average_True_Range': 'Average True Range@tv-basicstudies-1',
      'Awesome_Oscillator': 'Awesome Oscillator@tv-basicstudies-1',
      'Balance%1of%1Power': 'Balance of Power@tv-basicstudies-1',
      'Bollinger_Bands': 'Bollinger Bands@tv-basicstudies-1',
      'Bollinger_Bands_B': 'Bollinger Bands %B@tv-basicstudies-1',
      'Bollinger_Bands_Width': 'Bollinger Bands Width@tv-basicstudies-1',
      'Chaikin_Money_Flow': 'Chaikin Money Flow@tv-basicstudies-1',
      'Chaikin_Oscillator': 'Chaikin Oscillator@tv-basicstudies-1',
      'Chande%1Kroll%1Stop': 'Chande Kroll Stop@tv-basicstudies-1',
      'Chande_Momentum_Oscillator': 'Chande Momentum Oscillator@tv-basicstudies-1',
      'Chop%1Zone': 'chop_zone@tv-basicstudies-1',
      'Choppiness_Index': 'Choppiness Index@tv-basicstudies-1',
      'CCI': 'Commodity Channel Index@tv-basicstudies-1',
      'Connors_RSI': 'Connors RSI@tv-basicstudies-1',
      'Coppock%1Curve': 'Coppock Curve@tv-basicstudies-1',
      'Correlation_Coeff': 'Correlation Coeff@tv-basicstudies-1',
      'DPO': 'detrended_price_oscillator@tv-basicstudies-1',
      'Donchian_Channels': 'Donchian Channels@tv-basicstudies-1',
      'EOM': 'Ease of Movement@tv-basicstudies-1',
      'EFI': 'Elders Force Index@tv-basicstudies-1',
      'ENV': 'Envelope@tv-basicstudies-1',
      'Fisher_Transform': 'fisher_transform@tv-basicstudies-1',
      'Gaps': 'InactivityGaps@tv-basicstudies-1',
      'RCI_Ribbon': 'rank_correlation_index@tv-basicstudies-1',
      'Historical_Volatility': 'historical_volatility@tv-basicstudies-1',
      'Ichimoku%1Cloud': 'Ichimoku Cloud@tv-basicstudies-1',
      'Keltner_Channels': 'Keltner Channels@tv-basicstudies-1',
      'Klinger%1Oscillator': 'Klinger Oscillator@tv-basicstudies-1',
      'Know_Sure_Thing': 'Know Sure Thing@tv-basicstudies-1',
      'Linear_Regression': 'Linear Regression Curve@tv-basicstudies-1',
      'Mass%1Index': 'Mass Index@tv-basicstudies-1',
      'Median': 'Median Price@tv-basicstudies-1',
      'Momentum': 'Momentum@tv-basicstudies-1',
      'Money_Flow': 'Money Flow@tv-basicstudies-1',
      'MACD': 'Moving Average Convergence/Divergence@tv-basicstudies-1',
      'Net%1Volume': 'Net Volume@tv-basicstudies-1',
      'On_Balance_Volume': 'On Balance Volume@tv-basicstudies-1',
      'PSAR': 'Parabolic SAR@tv-basicstudies-1',
      'Volume%1Oscillator': 'Volume Oscillator@tv-basicstudies-1',
      'Pivot%1Points%1Standard': 'PivotPointsStandard@tv-basicstudies-80',
      'Price_Oscillator': 'Price Oscillator@tv-basicstudies-1',
      'Price_Volume_Trend': 'price_volume_trend@tv-basicstudies-1',
      'Rank_Correlation_Index': 'rank_correlation_index@tv-basicstudies-1',
      'ROC': 'rate_of_change@tv-basicstudies-1',
      'RSI': 'Relative Strength Index@tv-basicstudies-1',
      'Relative_Vigor_Index': 'Relative Vigor Index@tv-basicstudies-1',
      'Relative_Volatility_Index': 'Relative Volatility Index@tv-basicstudies-1',
      'SMI_Ergodic_Indicator_Oscillator': 'SMI Ergodic Indicator/Oscillator@tv-basicstudies-1',
      'SMI_Ergodic_Oscillator': 'SMI Ergodic Indicator/Oscillator@tv-basicstudies-1',
      'Stochastic': 'Stochastic@tv-basicstudies-1',
      'Stochastic_RSI': 'Stochastic RSI@tv-basicstudies-1',
      'Supertrend': 'SuperTrend@tv-basicstudies-1',
      'Trading%1Sessions': 'Sessions@tv-basicstudies-1',
      'Trend%1Strength%1Index': 'Trend Strength Index@tv-basicstudies-1',
      'TRIX': 'TRIX@tv-basicstudies-1',
      'True%1Strength%1Indicator': 'True Strength Indicator@tv-basicstudies-1',
      'Ultimate_Oscillator': 'ultimate_oscillator@tv-basicstudies-1',
      'VWAP': 'VWAP@tv-basicstudies-1',
      'VWMA': 'VWMA@tv-basicstudies-1',
      'Vortex%1Indicator': 'vortex_indicator@tv-basicstudies-1',
      'Williams_Alligator': 'Williams Alligator@tv-basicstudies-1',
      'Whilliams_Fractals': 'Williams Fractals@tv-basicstudies-1',
      'Willams_R': 'Willams %R@tv-basicstudies-1',
      'Zig_Zag': 'ZigZag@tv-basicstudies-1'
    };
    var engineReady = false;
    var seriesMeta = new Map();        // "<session>|<seriesKey>" -> {resolution, symbolId}
    var seriesVersion = new Map();     // "<session>|<seriesKey>" -> version ("s1")
    var history = new Map();           // "<session>|<seriesKey>" -> Map(barTime -> {i,v})
    var symbols = new Map();           // "<session>" -> symbolInfo (last resolved)
    var localStudies = new Map();      // "<session>|<studyId>" -> {turnaround,parentKey,script,engineId,inputs,ws}
    var pendingStudies = new Map();    // "<session>|<studyId>" -> {ws,obj,p,tries}
    var pendingOutgoing = [];          // study commands seen before the engine was ready
    var histSize = new Map();          // seriesKey -> last captured bar count
    var lastBarSig = new Map();        // seriesKey -> signature of the newest captured bar
    var recomputeTimers = new Map();   // seriesKey -> debounce timer
    var recomputeDirty = new Map();    // seriesKey -> data arrived while a recompute was pending
    var lastRecompute = new Map();     // seriesKey -> ts of last recompute (throttle)
    var pineStreams = new Map();       // "<session>|<studyId>" -> {session,parentKey,slug,barCount,firstT,lastT,lastBarSig,inputsJSON,resolution,completedFor}
    var pineStreamDead = new Set();    // study keys whose stream errored: legacy compute takes over

    // Compiled Pine scripts (registry). Descriptors bootstrap the worker;
    // metainfos are injected into the app's studies_metadata so the indicators
    // dialog lists them and the chart model can build their study instances.
    var pineDescriptors = [];          // (unused: PineTS computes, no descriptors)
    var pineMetas = [];                // metainfo objects (same order)
    var pineUserByRid = {};            // registry id -> engineId (User_<id>@tv-basicstudies-1)
    var pinePubByHash = {};            // PUB;<hash> -> engineId (Script$PUB;<hash>@tv-scripting-101)
    var pineStdByName = {};            // built-in wire name -> engineId (STD;<Name> stand-ins)
    var pinetsById = {};               // engineId -> registry entry with a runnable source

    function key(a, b) { return String(a) + '|' + String(b); }

    // ------------------------------------------------------------------ compiled Pine registry
    // app-local/pine/registry.json lists every build-time compiled script
    // (pine-build/compile.js); each entry's <id>.js evaluates to a worker
    // descriptor. Loads before the worker bootstraps so the first
    // configurationData message already carries serializedCustomIndicators.
    function evalDescriptorModule(src, id) {
      // The module only touches `self` (it pushes into self.__PINE_DESCRIPTORS__),
      // so it is evaluated against an isolated holder, not the window.
      var holder = {};
      new Function('self', 'window', 'document', src)(holder, undefined, undefined);
      var d = holder.__PINE_DESCRIPTORS__ || [];
      for (var i = 0; i < d.length; i++) {
        if (d[i] && d[i].metainfo) return d[i];
      }
      throw new Error('no descriptor in ' + id + '.js');
    }
    function loadPineRegistry() {
      return fetch(CFG.pineRegistryUrl).then(function (r) { return r.json(); }).then(function (reg) {
        // Keep the registry so route lookup can map facade ids (Script$USER;<rid>)
        // to the worker-registered engine ids.
        var regScripts = reg.scripts || [];
        // Load descriptors ONLY for scripts without a native twin: the worker
        // registers everything at boot, so skipping natively-covered built-ins
        // keeps boot cost proportional to what's actually missing.
        for (var j = 0; j < regScripts.length; j++) {
          var rs = regScripts[j];
          if (!rs || !rs.ok || !rs.metaId || !rs.src) continue;
          // Metainfo ships in registry.json; PineTS supplies values at compute
          // time, so no per-script descriptor module is fetched.
          pineMetas.push(rs.metainfo);
          pinetsById[rs.metaId] = rs;
          pineUserByRid[rs.id] = rs.metaId;
          if (rs.stdName) pineStdByName[rs.stdName] = rs.metaId;
        }
        if (pineMetas.length) log('pinets registry: ' + pineMetas.length + ' script(s) loaded');
      }).catch(function (e) {
        warn('pine registry load failed', e && e.message);
      });
    }

    // ------------------------------------------------------------------ on-demand user scripts
    // A script saved in the Pine editor during this session exists only in the
    // local store; it is not in the boot registry. Register it on demand by
    // fetching its translated metaInfo and wiring it into the same maps the
    // registry loader fills, so the worker can compute it with no page reload.
    var pineUserPending = {};
    function ensurePineUser(rid) {
      if (pineUserByRid[rid] && engine && engine.metaById.has(pineUserByRid[rid])) return Promise.resolve(true);
      if (pineUserPending[rid]) return pineUserPending[rid];
      var p = fetch('/pine-facade.tradingview.com/pine-facade/translate/USER;' + encodeURIComponent(rid) + '/last')
        .then(function (r) { return r.json(); })
        .then(function (j) {
          var mi = j && j.success && j.result && j.result.metaInfo;
          if (!mi || !mi.id) return false;
          var engineId = mi.id;
          pinetsById[engineId] = { id: rid, metaId: engineId, src: rid, name: mi.description, shortDescription: mi.shortDescription, metainfo: mi, ok: true };
          pineUserByRid[rid] = engineId;
          if (!engine.metaById.has(engineId)) {
            engine.metaById.set(engineId, mi);
            if (mi.shortDescription) engine.metaByShort.set(String(mi.shortDescription).toLowerCase(), engineId);
          }
          try { log('pine user registered ' + rid + ' -> ' + engineId); } catch (e1) {}
          return true;
        })
        .catch(function () { return false; });
      pineUserPending[rid] = p;
      return p;
    }
    // The USER facade id of a study, whether it came in the create_study script
    // string or must be read back from the chart model.
    function userRidOfScript(script) {
      var m = /^Script\$USER;([^@]+?)(?:@|$)/.exec(String(script || ''));
      return m ? m[1] : null;
    }
    function userRidOfStudy(studyId) {
      var s = null;
      var live = liveStudyMeta(studyId);
      if (live) s = live.fullId;
      if (!s) { var idx = ensureStudyIndex(); s = idx && idx[studyId] && idx[studyId].metaInfo; }
      var m = /Script\$USER;([^@]+?)@/.exec(String(s || ''));
      return m ? m[1] : null;
    }

    // ------------------------------------------------------------------ on-demand community scripts
    // A published/community script (Trending, Top, Editors' picks, search) is
    // not in the boot registry either. Register it on demand the same way: the
    // local facade compiles its metaInfo (fetching + v4->v5 normalizing the
    // public source), and the PineTS worker computes it from the served source.
    var pinePubPending = {};
    function ensurePinePub(hash, ver) {
      if (pinePubByHash[hash] && engine && engine.metaById.has(pinePubByHash[hash])) return Promise.resolve(true);
      if (pinePubPending[hash]) return pinePubPending[hash];
      var url = '/pine-facade.tradingview.com/pine-facade/translate/PUB;' + encodeURIComponent(hash)
        + '/' + encodeURIComponent(ver || 'last');
      var p = fetch(url)
        .then(function (r) { return r.json(); })
        .then(function (j) {
          var mi = j && j.success && j.result && j.result.metaInfo;
          if (!mi || !mi.id) return false;
          var engineId = mi.id;
          pinetsById[engineId] = { id: hash, metaId: engineId, src: 'PUB;' + hash, name: mi.description, shortDescription: mi.shortDescription, metainfo: mi, ok: true };
          pinePubByHash[hash] = engineId;
          if (!engine.metaById.has(engineId)) {
            engine.metaById.set(engineId, mi);
            if (mi.shortDescription) engine.metaByShort.set(String(mi.shortDescription).toLowerCase(), engineId);
          }
          try { log('pine pub registered ' + hash + ' -> ' + engineId); } catch (e1) {}
          return true;
        })
        .catch(function () { return false; });
      pinePubPending[hash] = p;
      return p;
    }
    function pubHashOfScript(script) {
      var m = /^Script\$PUB;([^@]+?)(?:@|$)/.exec(String(script || ''));
      return m ? m[1] : null;
    }
    function pubHashOfStudy(studyId) {
      var s = null;
      var live = liveStudyMeta(studyId);
      if (live) s = live.fullId;
      if (!s) { var idx = ensureStudyIndex(); s = idx && idx[studyId] && idx[studyId].metaInfo; }
      var m = /Script\$PUB;([^@]+?)@/.exec(String(s || ''));
      return m ? m[1] : null;
    }

    // ------------------------------------------------------------------ engine worker driver
    function Engine() {
      this.ready = false;
      this.failed = false;
      this.metaById = new Map();
      this.metaByShort = new Map();
      this.seq = 0;
      this.n = 0;
      this.session = 'cl_session_page';
      this._active = null;
      this._activeBars = [];
      this._symbolInfo = null;
      this._queue = Promise.resolve();
      var self = this;
      this._ready = new Promise(function (res) { self._resolveReady = res; });
      this._boot();
    }
    Engine.prototype._boot = function () {
      var self = this;
      // The compiled Pine descriptors must be ready before the bootstrap
      // message: the worker registers custom indicators exactly once, at
      // startup, from serializedCustomIndicators on that message.
      var pine = loadPineRegistry();
      fetch(CFG.engineUrl).then(function (r) { return r.text(); }).then(function (src) {
        if (src.indexOf(CFG.guardFrom) >= 0) src = src.replace(CFG.guardFrom, CFG.guardTo);
        else warn('guard site not found (engine changed?)');
        var url = URL.createObjectURL(new Blob([src], { type: 'application/javascript' }));
        self.worker = new Worker(url);
        self.worker.onmessage = function (e) { self._onMessage(e.data); };
        self.worker.onerror = function (e) { self.failed = true; self._resolveReady(); warn('worker error', e && e.message); };
        return pine.then(function () {
          self._send({
            configurationData: {
              supports_search: true, supports_group_request: false,
              supported_resolutions: ['1', '5', '15', '30', '60', '240', '1D', '1W'],
              exchanges: [], symbols_types: [],
            },
            // Disable the engine's DWM session aligner. It re-stamps daily bars to
            // the symbol's session start, which on this feed collides two bars per
            // week (the "every 5th bar is null" bug). With this flag the engine
            // keeps the exact timestamps and produces one value per chart bar.
            features: { disable_resolution_rebuild: true }, datafeedCapabilities: {},
            // Compiled Pine scripts: the worker evaluates each constructorSource
            // with PineJS/Std present and registers it in its study library, so
            // create_study for them computes natively (same path as built-ins).
            serializedCustomIndicators: pineDescriptors,
          });
        });
      }).catch(function (e) { self.failed = true; self._resolveReady(); warn('engine load failed', e && e.message); });
    };
    Engine.prototype._send = function (data) { if (this.worker) this.worker.postMessage(data); };
    Engine.prototype._reply = function (bs, args) {
      var self = this;
      setTimeout(function () {
        self._send({ type: 'datafeedBridgeCallback', bridgeSeq: bs, callbackIndex: 0, args: args });
      }, 0);
    };
    Engine.prototype._onMessage = function (m) {
      if (!m || typeof m !== 'object') return;
      var t = m.type;
      if (t === 'ready') {
        this.ready = true;
        var arr = m.studyMetaInfo || [];
        for (var i = 0; i < arr.length; i++) {
          var s = arr[i];
          this.metaById.set(s.id, s);
          if (s.shortDescription) this.metaByShort.set(String(s.shortDescription).toLowerCase(), s.id);
        }
        // The worker's ready message carries the custom studies' metainfo as
        // well; merge the registry copies in case the worker ever starts
        // without them (fallback transport), so computing still resolves.
        for (var pm = 0; pm < pineMetas.length; pm++) {
          var mt = pineMetas[pm];
          if (mt && mt.id && !this.metaById.has(mt.id)) {
            this.metaById.set(mt.id, mt);
            if (mt.shortDescription) this.metaByShort.set(String(mt.shortDescription).toLowerCase(), mt.id);
          }
        }
        log('engine ready studies=' + this.metaById.size + ' pine=' + pineMetas.length);
        this._resolveReady();
        onEngineReady();
        return;
      }
      if (t === 'datafeedBridge') { this._onBridge(m); return; }
      if (t === 'notificationBatch' && Array.isArray(m.messages)) {
        for (var k = 0; k < m.messages.length; k++) this._onNotification(m.messages[k].method, m.messages[k].params);
        return;
      }
      if (t === 'notification') { this._onNotification(m.method, m.params); return; }
      if (t === 'error') { warn('engine error', m.error); return; }
    };
    Engine.prototype._onBridge = function (m) {
      var bs = m.bridgeSeq, method = m.method;
      if (method === 'getServerTime') { this._reply(bs, [Math.floor(Date.now() / 1000)]); return; }
      if (method === 'resolveSymbol') { this._reply(bs, [this._symbolInfo || EMPTY_SYMBOL]); return; }
      if (method === 'getBars') {
        var pp = (m.args && m.args.periodParams) || {};
        var bars = this._activeBars || [];
        var from = pp.from, to = pp.to;
        var sel = (typeof from !== 'number') ? bars : bars.filter(function (b) { return b.t >= from && b.t <= to; });
        if (pp.countBack === 0 || sel.length === 0) { this._reply(bs, [[], { noData: true }]); return; }
        var out = sel.map(function (b) { return { time: b.t * 1000, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v }; });
        this._reply(bs, [out, { noData: false }]);
        return;
      }
      if (method === 'subscribeBars' || method === 'unsubscribeBars') return;
      this._reply(bs, [null]);
    };
    Engine.prototype._onNotification = function (method, params) {
      var a = this._active;
      if (!a || a.done) return;
      try {
        if (method === 'symbol_resolved') {
          if (params[1] !== a.symbolId) return;
          a.phase = 'series';
          this._send({
            type: 'createSeries', seq: ++this.seq, session: this.session, seriesId: a.seriesId,
            turnaround: 's' + a.n, symbolId: a.symbolId, resolution: a.resolution, timeframe: null,
            numbars: Math.max(1, this._activeBars.length),
          });
          return;
        }
        if (method === 'series_completed' || (method === 'timescale_completed' && a.phase === 'series')) {
          if (a.phase !== 'series') return;
          a.phase = 'study';
          this._send({
            type: 'createStudy', seq: ++this.seq, session: this.session, studyId: a.studyId,
            parentId: a.seriesId, turnaround: a.turnaround, studyName: a.engineId, inputs: a.inputs,
          });
          return;
        }
        if (method === 'data_update' && params[1] && typeof params[1] === 'object') {
          var node = params[1][a.studyId];
          if (node) {
            if (Array.isArray(node.series)) a.series = node.series;
            a.node = node;                       // raw node (inspect non-series payloads)
          }
          return;
        }
        if (method === 'study_completed') { this._finish(); return; }
        if (method === 'study_error') { warn('study_error', a.engineId, JSON.stringify(params).slice(0, 160)); a.series = null; this._finish(); return; }
      } catch (e) { warn('notify error', e && e.message); }
    };
    Engine.prototype._finish = function () {
      var a = this._active;
      if (!a || a.done) return;
      a.done = true;
      if (a.timer) clearTimeout(a.timer);
      this._active = null;
      this.lastNode = a.node || null;
      a.resolve(a.series);
    };
    Engine.prototype.resolveEngineId = function (wireName, map) {
      var code = String(wireName || '').replace(/@.*$/, '');
      // Compiled Pine sent with its facade identity
      // (Script$USER;<rid>@tv-scripting-101): map straight to the
      // worker-registered engine id for that registry script.
      var um = /^Script\$USER;([^@]+)@tv-scripting/.exec(String(wireName || ''));
      if (um && pineUserByRid[um[1]]) return pineUserByRid[um[1]];
      if (map && map[code]) return map[code];
      if (this.metaByShort.has(code.toLowerCase())) return this.metaByShort.get(code.toLowerCase());
      if (this.metaById.has(wireName)) return wireName;
      // Normalized fallback: match engine ids ignoring spaces/punctuation/case,
      // so a wire name like "ArnaudLegouxMovingAverage" still finds
      // "Arnaud Legoux Moving Average". Built once.
      var norm = code.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (norm) {
        if (!this._normById) {
          var self = this;
          this._normById = new Map();
          this.metaById.forEach(function (meta, id) {
            var base = String(id).replace(/@.*$/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
            if (base && !self._normById.has(base)) self._normById.set(base, id);
          });
        }
        var hit = this._normById.get(norm);
        if (hit) return hit;
      }
      return null;
    };
    Engine.prototype.buildInputs = function (engineId, seriesId, inputs) {
      var meta = this.metaById.get(engineId);
      var out = {};
      if (meta && Array.isArray(meta.inputs)) for (var i = 0; i < meta.inputs.length; i++) out[meta.inputs[i].id] = meta.inputs[i].defval;
      if ('symbol' in out) out.symbol = seriesId;
      if (inputs && typeof inputs === 'object') for (var k in inputs) if (Object.prototype.hasOwnProperty.call(inputs, k) && k in out) out[k] = inputs[k];
      return out;
    };
    Engine.prototype.computeStudy = function (req) {
      var self = this, run = function () { return self._computeStudy(req); };
      var p = this._queue.then(run, run);
      this._queue = p.then(function () {}, function () {});
      return p;
    };
    // ------------------------------------------------------------------ PineTS compute core
    // One shared worker runs the single PineTS bundle. Every Pine-backed study
    // (registry entry with a source) computes here instead of driving the
    // captured engine worker.
    Engine.prototype._ensurePinetsWorker = function () {
      var self = this;
      if (this._pinetsWorker) return this._pinetsWorker;
      this._pinetsWorker = new Worker('/app-local/pinets/pinets.worker.js');
      this._pinetsPending = new Map();
      this._pinetsSeq = 0;
      this._pinetsWorker.onmessage = function (e) {
        var d = e.data || {};
        if (d.t) { handleStreamEvent(d); return; }   // stream event (no request id)
        var cb = self._pinetsPending.get(d.id);
        if (cb) { self._pinetsPending.delete(d.id); cb(d); }
      };
      this._pinetsWorker.onerror = function (e) {
        warn('pinets worker error', e && e.message);
        self._pinetsPending.forEach(function (cb) { cb({ ok: false, error: 'worker error' }); });
        self._pinetsPending.clear();
        self._pinetsWorker = null;
      };
      return this._pinetsWorker;
    };
    Engine.prototype._pinetsCall = function (payload) {
      var self = this;
      this._ensurePinetsWorker();
      return new Promise(function (resolve) {
        var pid = 'pt' + (++self._pinetsSeq);
        self._pinetsPending.set(pid, resolve);
        payload.id = pid;
        self._pinetsWorker.postMessage(payload);
        setTimeout(function () {
          if (self._pinetsPending.has(pid)) {
            self._pinetsPending.delete(pid);
            resolve({ ok: false, error: 'pinets timeout' });
          }
        }, 30000);
      });
    };
    Engine.prototype._computePinets = function (entry, req) {
      var self = this;
      var bars = req.bars || [];
      return this._pinetsCall({
        slug: entry.src,
        symbol: (req.symbolInfo && (req.symbolInfo.ticker || req.symbolInfo.name || req.symbolInfo.full_name)) || null,
        bars: bars.map(function (b) { return { t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: (typeof b.v === 'number' ? b.v : 0) }; }),
        inputs: req.inputs || {},
        resolution: req.resolution || '1',
      }).then(function (res) {
        if (!res || !res.ok || !Array.isArray(res.rows)) {
          warn('pinets ' + entry.src + ' failed: ' + (res && res.error));
          return null;
        }
        var out = [];
        for (var i = 0; i < res.rows.length; i++) out.push({ value: res.rows[i] });
        // Drawings ride along on the result array so concurrent studies cannot
        // clobber each other (a shared lastPinets* slot would race).
        out.pinets = true;
        out.pinetsWire = res.wire || null;
        return out;
      });
    };
    Engine.prototype._computeStudy = function (req) {
      var self = this;
      return this._ready.then(function () {
        // Pine-backed studies compute in the PineTS worker, independent of the
        // captured engine worker (it may be absent or failed).
        var pe = pinetsById[req.engineId];
        if (pe) return self._computePinets(pe, req);
        if (self.failed || !self.ready) return null;
        var engineId = req.engineId;
        if (!self.metaById.has(engineId)) return null;
        return new Promise(function (resolve) {
          var n = ++self.n;
          var seriesId = 'sds_' + n, symbolId = 'sym_' + n, studyId = 'st_' + n, turnaround = 'st' + n;
          var inputs = self.buildInputs(engineId, seriesId, req.inputs);
          var all = req.bars || [];
          // No bar limit: compute over every bar currently loaded on the chart,
          // exactly like TradingView. As older history is scrolled in, the study
          // is recomputed over the full loaded range.
          self._activeBars = all;
          // Give each computation its own datafeed thread. The worker caches
          // bars by symbol ticker and would otherwise keep serving the very
          // first bar set forever (studies never extending as older bars load).
          var si = {};
          var base = req.symbolInfo || EMPTY_SYMBOL;
          for (var sk in base) si[sk] = base[sk];
          si.ticker = 'L' + n + '_' + Date.now();
          si.name = si.ticker; si.full_name = si.ticker;
          self._symbolInfo = si;
          self.session = 'cl_' + n + '_' + Date.now();
          var a = { n: n, seriesId: seriesId, symbolId: symbolId, studyId: studyId, turnaround: turnaround,
            engineId: engineId, inputs: inputs, resolution: req.resolution || '1', phase: 'resolving', series: null, done: false, resolve: resolve };
          a.timer = setTimeout(function () { warn('timeout', engineId); a.series = null; self._finish(); }, 15000);
          self._active = a;
          self._send({ type: 'chartCreateSession', seq: ++self.seq, session: self.session });
          self._send({ type: 'resolveSymbol', seq: ++self.seq, session: self.session, symbolId: symbolId,
            symbolName: '={"adjustment":"splits","symbol":"LOCAL_' + n + '_' + Date.now() + '"}' });
        });
      });
    };
    var EMPTY_SYMBOL = {
      name: 'SYM', full_name: 'SYM', ticker: 'SYM', description: '',
      type: 'stock', session: '24x7', timezone: 'Etc/UTC',
      exchange: 'EX', listed_exchange: 'EX', currency_code: 'USD',
      pricescale: 100, minmov: 1, minmov2: 0,
      has_intraday: true, has_daily: true, has_weekly_and_monthly: true,
      supported_resolutions: ['1', '5', '15', '30', '60', '240', '1D', '1W'],
    };

    var engine = new Engine();

    function onEngineReady() {
      engineReady = true;
      var q = pendingOutgoing; pendingOutgoing = [];
      for (var i = 0; i < q.length; i++) routeStudy(q[i].ws, q[i].obj, q[i].p);
      flushPendingStudies();
    }

    function engineResolution(requested, bars) {
      var r = parseResolution(requested);
      if (r) {
        if (r.kind === 'minutes') return String(r.value);
        if (r.kind === 'seconds') return r.value + 'S';
        if (r.kind === 'days') return r.value + 'D';
        if (r.kind === 'weeks') return r.value + 'W';
        if (r.kind === 'months') return r.value + 'M';
      }
      if (bars.length >= 2) {
        var dt = bars[bars.length - 1].t - bars[bars.length - 2].t;
        if (dt > 0) { if (dt % 86400 === 0) return (dt / 86400) + 'D'; return String(Math.max(1, Math.round(dt / 60))); }
      }
      return '1';
    }
    function parseResolution(raw) {
      if (typeof raw !== 'string') return null;
      var m = raw.match(/^(\d+)([SDWM]?)$/);
      if (!m) return null;
      var v = Number(m[1]), u = m[2];
      if (u === '') return { kind: 'minutes', value: v };
      if (u === 'S') return { kind: 'seconds', value: v };
      if (u === 'D') return { kind: 'days', value: v };
      if (u === 'W') return { kind: 'weeks', value: v };
      if (u === 'M') return { kind: 'months', value: v };
      return null;
    }
    function engineSymbolInfo(session, symbolId) {
      var s = symbolId ? symbols.get(key(session, symbolId)) : null;
      var out = {};
      for (var k in EMPTY_SYMBOL) out[k] = EMPTY_SYMBOL[k];
      if (s && typeof s === 'object') { for (var kk in s) out[kk] = s[kk]; }
      if (!out.name) out.name = out.ticker || out.full_name || 'SYM';
      // `ticker` is what the store/cache keys use; never leave the placeholder
      // 'SYM' on an info that did resolve to a real instrument name.
      if (!out.ticker || out.ticker === 'SYM') out.ticker = out.full_name || out.name;
      if (!out.session) out.session = '24x7';
      if (typeof out.pricescale !== 'number') out.pricescale = 100;
      if (typeof out.minmov !== 'number') out.minmov = 1;
      return out;
    }
    // Ticker a captured bar set belongs to. A series only records its symbol id,
    // so resolve it through the captured symbol_resolved payload. `null` means
    // "not known yet" (nothing was resolved for that id), never "no symbol".
    function historyTicker(hk) {
      var sm = seriesMeta.get(hk);
      if (!sm || !sm.symbolId) return null;
      var i = String(hk).indexOf('|');
      if (i < 0) return null;
      var info = symbols.get(key(String(hk).slice(0, i), sm.symbolId));
      if (!info) return null;
      return info.name || info.full_name || info.ticker || null;
    }
    function localStudyContext(session, parentKey) {
      var hk = key(session, parentKey);
      var h = history.get(hk);
      var metaKey = hk;
      // A study is sometimes created before the bars it depends on reach us:
      // the chart restores a layout study before its main series data is
      // captured, or the study hangs off a series name we did not see. Rather
      // than leave the study waiting forever (legend spins, nothing draws),
      // compute it over the fullest bar set we actually have -- preferring one
      // captured under the same chart session, so a study on the visible chart
      // still lines up with the candles under it.
      if (!h || h.size < 3) {
        // Never borrow another instrument's bars: a study drawn from foreign
        // prices lands at completely different levels (EURUSD EMAs on a gold
        // pane), stretches the pane's price scale and leaves flat tails past
        // the last candle. Only the study's own ticker, or -- when the ticker
        // is not resolved yet -- the same chart session, may stand in.
        var wantTicker = historyTicker(hk);
        var sessPrefix = String(session) + '|';
        var bestK = null, bestScore = 0;
        history.forEach(function (m, k) {
          if (!m || m.size <= 0) return;
          var sameSession = k.indexOf(sessPrefix) === 0;
          if (wantTicker) {
            if (historyTicker(k) !== wantTicker) return;
          } else if (!sameSession) {
            return;
          }
          var score = m.size + (sameSession ? 1e9 : 0);
          if (score > bestScore) { bestScore = score; bestK = k; }
        });
        if (bestK) { h = history.get(bestK); metaKey = bestK; }
      }
      if (!h || h.size < 3) return null;
      var arr = [];
      h.forEach(function (e) {
        if (e && Array.isArray(e.v) && typeof e.i === 'number' && typeof e.v[0] === 'number' && typeof e.v[4] === 'number') arr.push(e);
      });
      if (arr.length < 3) return null;
      arr.sort(function (a, b) { return a.v[0] - b.v[0]; });
      var meta = seriesMeta.get(metaKey) || {};
      var resolution = engineResolution(meta.resolution, bars0(arr));
      var bars = arr.map(function (e) {
        return { t: e.v[0], o: e.v[1], h: e.v[2], l: e.v[3], c: e.v[4], v: typeof e.v[5] === 'number' ? e.v[5] : 0 };
      });
      var indexByTime = new Map();
      for (var i = 0; i < arr.length; i++) indexByTime.set(bars[i].t, arr[i].i);
      // The chart moves all series data by `index_diff` when it prepends older
      // bars, so a cached bar->index can go stale. Prefer the chart's own current
      // indexing when it covers these bars (main series); fall back otherwise.
      var liveIdx = liveIndexByTime(bars);
      if (liveIdx) indexByTime = liveIdx;
      var symbolInfo = engineSymbolInfo(session, meta.symbolId);
      // The ticker the studied series really belongs to. `engineSymbolInfo`
      // invents 'SYM' when the symbol is not resolved yet (a restored layout
      // study is created before its symbol_resolved arrives), and that made
      // study-cache rows key on 'SYM' instead of the instrument. Resolve the
      // ticker from the series itself and expose it alongside the info.
      var ctxTicker = historyTicker(metaKey) || null;
      if (ctxTicker && !symbolInfo.ticker) symbolInfo.ticker = ctxTicker;
      return { bars: bars, indexByTime: indexByTime, resolution: resolution, symbolInfo: symbolInfo, ticker: ctxTicker };
    }
    function bars0(arr) {
      var out = [];
      for (var i = 0; i < arr.length; i++) out.push({ t: arr[i].v[0] });
      return out;
    }
    // Build a time -> bar index map from the chart's *current* main series. The
    // captured index can lag after the chart prepends history (index_diff), which
    // makes injected study values land on the wrong candles. Only use this when
    // the chart's bars actually cover the captured set (i.e. it is that series).
    function liveIndexByTime(bars) {
      try {
        var chart = window.TradingViewApi && window.TradingViewApi.activeChart();
        var model = chart && chart._chartWidget && chart._chartWidget.model();
        var series = model && model.mainSeries && model.mainSeries();
        if (!series || typeof series.bars !== 'function') return null;
        var b = series.bars();
        var fi = b.firstIndex(), li = b.lastIndex();
        if (typeof fi !== 'number' || typeof li !== 'number' || li < fi) return null;
        var map = new Map();
        for (var x = fi; x <= li; x++) {
          var v = b.valueAt(x);
          if (v && typeof v[0] === 'number') map.set(v[0], x);
        }
        if (bars && bars.length) {
          var hit = 0;
          for (var i = 0; i < bars.length; i++) if (map.has(bars[i].t)) hit++;
          if (hit < bars.length * 0.5) return null;
        }
        return map;
      } catch (e) { return null; }
    }

    // ------------------------------------------------------------------ STD; identity
    // The chart identifies every study by its layout source id (the same id the
    // app puts in create_study), so we can recover a "STD;" study's real identity
    // from the chart even though its wire payload is encrypted.
    var studyIndex = null;             // studyId -> { metaInfo, inputs }
    function ingestContent(content) {
      var charts = (content && content.charts) || [];
      for (var c = 0; c < charts.length; c++) {
        var panes = charts[c].panes || [];
        for (var pi = 0; pi < panes.length; pi++) {
          var srcs = panes[pi].sources || [];
          for (var si = 0; si < srcs.length; si++) {
            var s = srcs[si];
            if (!s || !s.id) continue;
            var mi = s.metaInfo;
            if (mi && typeof mi === 'object') mi = mi.fullId || mi.id;
            studyIndex[s.id] = { metaInfo: mi, inputs: (s.state && s.state.inputs) || null };
          }
        }
      }
    }
    function ensureStudyIndex() {
      if (studyIndex) return studyIndex;
      var content = null;
      try { content = window.initData && window.initData.content; } catch (e) {}
      if (typeof content === 'string') { try { content = JSON.parse(content); } catch (e) { content = null; } }
      if (content && content.charts && content.charts.length) { studyIndex = {}; ingestContent(content); }
      return studyIndex;
    }
    // Fallback for when the page no longer exposes initData.
    function fetchStudyIndex() {
      if (studyIndex) return;
      var uid = (location.pathname.match(/\/chart\/([^/]+)\//) || [])[1];
      if (!uid) return;
      fetch('/chart/' + uid + '/json/').then(function (r) { return r.json(); }).then(function (j) {
        if (studyIndex) return;
        var content = j && j.content;
        if (typeof content === 'string') { try { content = JSON.parse(content); } catch (e) { return; } }
        if (content && content.charts && content.charts.length) { studyIndex = {}; ingestContent(content); }
      }).catch(function () {});
    }
    function liveStudyMeta(studyId) {
      try {
        var api = window.TradingViewApi;
        var chart = api && api.activeChart();
        var model = chart && chart._chartWidget && chart._chartWidget.model();
        if (!model) return null;
        var src = model.dataSourceForId ? model.dataSourceForId(studyId) : null;
        if (!src && model.dataSources) {
          var all = model.dataSources() || [];
          for (var i = 0; i < all.length; i++) {
            var id = null;
            try { id = all[i].id && all[i].id(); } catch (e) {}
            if (id === studyId) { src = all[i]; break; }
          }
        }
        if (!src) return null;
        var mi = src.metaInfo && src.metaInfo();
        var fullId = mi && (mi.fullId || mi.id);
        var inputs = null;
        try { inputs = src.inputs && src.inputs(); } catch (e) {}
        return fullId ? { fullId: fullId, inputs: inputs } : null;
      } catch (e) { return null; }
    }
    function inputValue(v) { return (v && typeof v === 'object' && 'v' in v) ? v.v : v; }
    function resolveStdStudy(studyId) {
      var entry = null;
      var live = liveStudyMeta(studyId);
      if (live) entry = { metaInfo: live.fullId, inputs: live.inputs };
      if (!entry) { var idx = ensureStudyIndex(); if (idx && idx[studyId]) entry = idx[studyId]; }
      if (!entry) return null;
      // Compiled Pine: the chart registers the study with its facade identity
      // (Script$USER;<rid>@tv-scripting-...). This also covers the opaque
      // Script@...-101! create_study form, which is picked up by the retry
      // loop below once the chart model knows the study's metaInfo.
      var mu = /^Script\$USER;([^@]+)@tv-scripting/.exec(String(entry.metaInfo || ''));
      if (mu) {
        var engineIdU = pineUserByRid[mu[1]];
        if (!engineIdU || !engine.metaById.has(engineIdU)) return null;
        try { log('pine ' + studyId + ' ' + mu[1] + ' -> ' + engineIdU); } catch (eU) {}
        var metaU = engine.metaById.get(engineIdU);
        var outU = {}, srcU = entry.inputs || {};
        if (metaU && metaU.inputs) {
          for (var j = 0; j < metaU.inputs.length; j++) {
            var defu = metaU.inputs[j].defval;
            var valu = inputValue(srcU['in_' + j]);
            if (valu !== undefined && (defu === undefined || defu === null || typeof valu === typeof defu)) {
              outU[metaU.inputs[j].id] = valu;
            }
          }
        }
        return { engineId: engineIdU, inputs: outU };
      }
      // Public/community script: same facade identity shape (Script$PUB;<hash>),
      // registered on demand by ensurePinePub.
      var mp = /^Script\$PUB;([^@]+)@tv-scripting/.exec(String(entry.metaInfo || ''));
      if (mp) {
        var engineIdP = pinePubByHash[mp[1]];
        if (!engineIdP || !engine.metaById.has(engineIdP)) return null;
        try { log('pine pub ' + studyId + ' ' + mp[1] + ' -> ' + engineIdP); } catch (eP) {}
        var metaP = engine.metaById.get(engineIdP);
        var outP = {}, srcP = entry.inputs || {};
        if (metaP && metaP.inputs) {
          for (var kp = 0; kp < metaP.inputs.length; kp++) {
            var defp = metaP.inputs[kp].defval;
            var valp = inputValue(srcP['in_' + kp]);
            if (valp !== undefined && (defp === undefined || defp === null || typeof valp === typeof defp)) {
              outP[metaP.inputs[kp].id] = valp;
            }
          }
        }
        return { engineId: engineIdP, inputs: outP };
      }
      var m = /^Script\$STD;([^@]+)@tv-scripting/.exec(String(entry.metaInfo || ''));
      if (!m) return null;
      // Native twins first (verified), compiled stand-ins second.
      var engineId = STD_TO_ENGINE[m[1]] || pineStdByName[m[1]];
      if (!engineId || !engine.metaById.has(engineId)) return null;
      try { log('std ' + studyId + ' ' + m[1] + ' -> ' + engineId); } catch (e) {}
      var meta = engine.metaById.get(engineId);
      var out = {}, src = entry.inputs || {};
      if (meta && meta.inputs) {
        for (var i = 0; i < meta.inputs.length; i++) {
          var def = meta.inputs[i].defval;
          var val = inputValue(src['in_' + i]);
          // Blind positional mapping breaks scripts whose input order differs
          // from the engine's meta (e.g. KAMA / RCI ribbon put the price source
          // first), shoving "close" into a numeric period and yielding an
          // all-null series. Only accept the value when its type matches the
          // engine input's declared default.
          if (val !== undefined && (def === undefined || def === null || typeof val === typeof def)) {
            out[meta.inputs[i].id] = val;
          }
        }
      }
      return { engineId: engineId, inputs: out };
    }

    // ------------------------------------------------------------------ local study routing
    function routeStudy(ws, obj, p) {
      var m = obj.m;
      if (m === 'create_study' || m === 'modify_study') {
        var session = p[0], studyId = p[1];
        var sKey = key(session, studyId);
        var isModify = (m === 'modify_study');
        var prev = localStudies.get(sKey);
        var turnaround, parentKey, script, inputs, resolved = null;
        if (isModify) {
          if (!prev) return false;                 // not ours -> server handles it
          turnaround = prev.turnaround; parentKey = prev.parentKey; script = prev.script;
          inputs = p[3];
          if (prev.resolvedInputs) resolved = prev.resolvedInputs;
        } else {
          turnaround = p[2]; parentKey = p[3]; script = p[4]; inputs = p[5];
        }
        var engineId = engine.resolveEngineId(script, studyMap);
        if (!engineId) {
          // Standard Pine built-in sent opaque (Script@tv-scripting-101!): recover
          // its identity from the chart and compute the native twin locally.
          var std = resolveStdStudy(studyId);
          if (std) { engineId = std.engineId; resolved = std.inputs; }
        }
        if (!engineId && isModify) {
          if (!prev) return false;
          // Our previously declined study: silence further input changes locally.
          var dk = (seriesVersion.get(key(session, parentKey)) || 's1') + '_' + turnaround;
          try { ws.__inject({ m: 'study_completed', p: [session, studyId, dk] }); } catch (e2) {}
          return true;
        }
        if (!engineId) {
          // Pine scripts can arrive opaque (Script@tv-scripting-101!) before the
          // chart model knows their metaInfo, and a script saved earlier in this
          // session is not in the boot registry at all. In both cases the real
          // identity becomes available shortly — recover it from the chart,
          // register a saved USER script on demand, and retry briefly before
          // declining locally (silent, no server contact).
          var scriptStr = String(script || '');
          var pubIdIn = inputs && /^PUB;/.test(String(inputs.pineId || '')) ? String(inputs.pineId) : '';
          var isPineScript = /^Script@/.test(scriptStr) || /^Script\$USER;/.test(scriptStr)
            || /^Script\$PUB;/.test(scriptStr) || !!pubIdIn;
          localStudies.set(sKey, { turnaround: turnaround, parentKey: parentKey, script: script, engineId: null, inputs: inputs, resolvedInputs: resolved, ws: ws });
          if (isPineScript && !isModify) {
            var decline = function () {
              try { log('declined ' + m + ' script=' + script + ' (local, silent)'); } catch (e3) {}
              try { window.__LOCAL_ENGINE__.lastDeclined = { m: m, p: p }; } catch (eD) {}
              try { (window.__LOCAL_ENGINE__.results = window.__LOCAL_ENGINE__.results || []).push({ id: studyId, kind: 'declined', script: String(script) }); } catch (eR3) {}
              try { ws.__inject({ m: 'study_loading', p: [session, studyId, (seriesVersion.get(key(session, parentKey)) || 's1') + '_' + turnaround] }); } catch (e4) {}
              try { ws.__inject({ m: 'study_completed', p: [session, studyId, (seriesVersion.get(key(session, parentKey)) || 's1') + '_' + turnaround] }); } catch (e5) {}
            };
            (function attempt(n) {
              var std = resolveStdStudy(studyId);
              if (std) {
                var plan2 = { ws: ws, session: session, studyId: studyId, turnaround: turnaround, parentKey: parentKey,
                  script: script, inputs: std.inputs, engineId: std.engineId,
                  seriesVer: seriesVersion.get(key(session, parentKey)) || 's1' };
                localStudies.set(sKey, { turnaround: turnaround, parentKey: parentKey, script: script, engineId: std.engineId, inputs: std.inputs, resolvedInputs: std.inputs, ws: ws });
                plan2.key = plan2.seriesVer + '_' + turnaround;
                var ctx2 = localStudyContext(session, parentKey);
                if (ctx2) runLocalStudy(plan2, ctx2);
                else pendingStudies.set(sKey, { ws: ws, obj: obj, p: p, plan: plan2, tries: 0, since: Date.now() });
                return;
              }
              // A locally saved USER script this session has never seen:
              // register it (fetch its translated metaInfo) and try again.
              var rid = userRidOfScript(script) || userRidOfStudy(studyId);
              if (rid && !(pineUserByRid[rid] && engine.metaById.has(pineUserByRid[rid]))) {
                ensurePineUser(rid).then(function (okR) {
                  if (okR) { attempt(n); return; }
                  if (n > 0) { setTimeout(function () { attempt(n - 1); }, 250); return; }
                  decline();
                }, function () {
                  if (n > 0) { setTimeout(function () { attempt(n - 1); }, 250); return; }
                  decline();
                });
                return;
              }
              // A community/published script (Trending/Top/Editors' picks):
              // register it (fetch + compile its public metaInfo) and retry.
              var ph = pubHashOfScript(script) || pubHashOfStudy(studyId)
                || (pubIdIn ? pubIdIn.replace(/^PUB;/, '') : null);
              if (ph && !(pinePubByHash[ph] && engine.metaById.has(pinePubByHash[ph]))) {
                ensurePinePub(ph, inputs && inputs.pineVersion).then(function (okP) {
                  if (okP) { attempt(n); return; }
                  if (n > 0) { setTimeout(function () { attempt(n - 1); }, 250); return; }
                  decline();
                }, function () {
                  if (n > 0) { setTimeout(function () { attempt(n - 1); }, 250); return; }
                  decline();
                });
                return;
              }
              if (n > 0) { setTimeout(function () { attempt(n - 1); }, 250); return; }
              decline();
            })(12);
            return true;
          }
          // Unknown study (user Pine, unmapped built-in): decline LOCALLY. It is
          // never sent upstream, so the feed never sees a study and can never
          // answer with subscription capping. The pane renders silently empty.
          try { log('declined ' + m + ' script=' + script + ' (local, silent)'); } catch (e3) {}
              try { (window.__LOCAL_ENGINE__.results = window.__LOCAL_ENGINE__.results || []).push({ id: studyId, kind: 'declined', script: String(script) }); } catch (eR3) {}
          try { ws.__inject({ m: 'study_loading', p: [session, studyId, (seriesVersion.get(key(session, parentKey)) || 's1') + '_' + turnaround] }); } catch (e4) {}
          try { ws.__inject({ m: 'study_completed', p: [session, studyId, (seriesVersion.get(key(session, parentKey)) || 's1') + '_' + turnaround] }); } catch (e5) {}
          return true;                               // swallowed - no server contact
        }
        if (resolved) inputs = resolved;
        var plan = { ws: ws, session: session, studyId: studyId, turnaround: turnaround, parentKey: parentKey,
          script: script, inputs: inputs, engineId: engineId,
          seriesVer: seriesVersion.get(key(session, parentKey)) || 's1' };
        localStudies.set(sKey, { turnaround: turnaround, parentKey: parentKey, script: script, engineId: engineId, inputs: inputs, resolvedInputs: resolved, ws: ws });
        plan.key = plan.seriesVer + '_' + turnaround;
        var ctx = localStudyContext(session, parentKey);
        if (ctx) { runLocalStudy(plan, ctx); }
        else { pendingStudies.set(sKey, { ws: ws, obj: obj, p: p, plan: plan, tries: 0, since: Date.now() }); }
        return true;                               // swallowed
      }
      if (m === 'remove_study') {
        var s2 = p[0], id2 = p[1], k2 = key(s2, id2);
        if (localStudies.has(k2)) {
          localStudies.delete(k2); pendingStudies.delete(k2);
          closeStream(k2); pineStreamDead.delete(k2);
          return true;
        }
        if (pendingStudies.has(k2)) { pendingStudies.delete(k2); closeStream(k2); return true; }
        return false;
      }
      return false;
    }

    // ------------------------------------------------------------------ PineTS streaming engine side
    // Each Pine-backed study owns a persistent stream in the worker
    // (PineTS.stream). syncStream() compares the chart's current bar set with
    // what the stream was built from and decides:
    //   open    - no stream yet (first computation of the study);
    //   restart - structure changed (new bar closed, older history loaded,
    //             inputs/resolution/script changed): the stream's var snapshot
    //             is only valid for same-bar updates, so it must rebuild;
    //   feed    - only the newest bar's values changed: push that one bar and
    //             PineTS re-executes just the last bar from its snapshot (~ms).
    // Streamed rows arrive as 'rows' events and are injected as du patches --
    // the chart's PlotList.merge patches values by bar index, so tail-only
    // updates are exact. Everything else (native STD studies, errored streams)
    // goes through runLocalStudyLegacy().
    var STREAM_MAX_BARS = 30000; // cap per stream: protects the worker on huge histories

    function streamBarsOf(bars) {
      var out = [];
      var from = bars.length > STREAM_MAX_BARS ? bars.length - STREAM_MAX_BARS : 0;
      for (var i = from; i < bars.length; i++) {
        var b = bars[i];
        out.push({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: (typeof b.v === 'number' ? b.v : 0) });
      }
      return out;
    }
    function lastBarSigOf(bars) {
      var n = bars.length;
      if (!n) return '';
      var b = bars[n - 1];
      return [b.o, b.h, b.l, b.c, (typeof b.v === 'number' ? b.v : 0)].join(',');
    }
    function streamPost(payload) {
      try { engine._ensurePinetsWorker().postMessage(payload); } catch (e) { warn('stream post failed: ' + (e && e.message)); }
    }
    function streamAnnounceLoading(rec, plan, quiet) {
      if (quiet) return;
      var keyv = (seriesVersion.get(key(plan.session, plan.parentKey)) || plan.seriesVer || 's1') + '_' + plan.turnaround;
      try { plan.ws.__inject({ m: 'study_loading', p: [plan.session, plan.studyId, keyv] }); } catch (e) {}
    }

    // Task 3 (data engine): commit mode. A closed bar no longer restarts the
    // study — the last bars are fed to the existing stream and Pine re-runs
    // just those. Rollback: set STREAM_COMMIT to false and the restart-only
    // behaviour returns (the worker keeps accepting both shapes).
    var STREAM_COMMIT = true;

    function symbolOfCtx(ctx) {
      var si = ctx && ctx.symbolInfo;
      // Prefer the resolved full ticker ("CRYPTO:NEARUSD"): the bar store and
      // /api/local/bars are keyed by it, and so must the study cache be.
      var full = si && si.full_name;
      if (full && String(full).indexOf(':') > 0) return String(full);
      var tk = (ctx && ctx.ticker) || (si && (si.name || si.ticker)) || null;
      // Never hand the store/cache the placeholder name engineSymbolInfo
      // invents when a symbol is still unresolved.
      if (tk === 'SYM') tk = null;
      return tk || null;
    }

    function syncStream(plan, ctx, pe, quiet) {
      var sKey = key(plan.session, plan.studyId);
      var bars = ctx.bars || [];
      if (!bars.length) return false;
      var rec = pineStreams.get(sKey);
      var inputsJSON = JSON.stringify(plan.inputs || {});
      var resolution = ctx.resolution || '1';
      var firstT = bars[0].t, lastT = bars[bars.length - 1].t;
      var sig = lastBarSigOf(bars);
      if (!rec) {
        // A restored layout study is created before its symbol resolves. Opening
        // the stream now would carry symbol=null, and the study cache (keyed by
        // script + symbol + tf + inputs) would never be consulted or written.
        // Defer: the next sync after symbol_resolved opens it with the real
        // ticker. Nothing is announced, so the legend does not spin on a stream
        // that was never started.
        var openSym = symbolOfCtx(ctx);
        if (!openSym) { log('stream defer ' + plan.studyId + ' (symbol not resolved)'); return 'defer'; }
        rec = { session: plan.session, parentKey: plan.parentKey, slug: pe.src,
          barCount: bars.length, firstT: firstT, lastT: lastT, lastBarSig: sig,
          inputsJSON: inputsJSON, resolution: resolution, completedFor: null, since: Date.now(), cachedDraw: false };
        pineStreams.set(sKey, rec);
        streamAnnounceLoading(rec, plan, quiet);
        log('stream open ' + plan.studyId + ' symbol=' + openSym + ' res=' + resolution);
        streamPost({ t: 'open', sid: sKey, slug: pe.src, symbol: openSym,
          inputs: plan.inputs || {}, resolution: resolution, bars: streamBarsOf(bars) });
        return true;
      }
      if (rec.slug !== pe.src) {
        streamPost({ t: 'close', sid: sKey });
        pineStreams.delete(sKey);
        return syncStream(plan, ctx, pe, quiet);
      }
      // A cached draw has no worker stream behind it yet: the first real
      // change re-opens with the full bar set instead of feeding a stream
      // that does not exist.
      if (rec.cachedDraw) {
        rec.cachedDraw = false;
        rec.barCount = bars.length; rec.firstT = firstT; rec.lastT = lastT;
        rec.inputsJSON = inputsJSON; rec.resolution = resolution;
        rec.completedFor = null; rec.lastBarSig = sig;
        streamAnnounceLoading(rec, plan, quiet);
        streamPost({ t: 'open', sid: sKey, slug: pe.src, symbol: symbolOfCtx(ctx),
          inputs: plan.inputs || {}, resolution: resolution, bars: streamBarsOf(bars) });
        return true;
      }
      if (rec.inputsJSON !== inputsJSON || rec.resolution !== resolution) {
        rec.barCount = bars.length; rec.firstT = firstT; rec.lastT = lastT;
        rec.inputsJSON = inputsJSON; rec.resolution = resolution;
        rec.completedFor = null; rec.lastBarSig = sig;
        streamAnnounceLoading(rec, plan, quiet);
        streamPost({ t: 'restart', sid: sKey, slug: pe.src, symbol: symbolOfCtx(ctx), inputs: plan.inputs || {}, resolution: resolution, bars: streamBarsOf(bars) });
        return true;
      }
      if (rec.firstT !== firstT || bars.length < rec.barCount) {
        rec.barCount = bars.length; rec.firstT = firstT; rec.lastT = lastT;
        rec.inputsJSON = inputsJSON; rec.resolution = resolution;
        rec.completedFor = null; rec.lastBarSig = sig;
        streamAnnounceLoading(rec, plan, quiet);
        streamPost({ t: 'restart', sid: sKey, slug: pe.src, symbol: symbolOfCtx(ctx), inputs: plan.inputs || {}, resolution: resolution, bars: streamBarsOf(bars) });
        return true;
      }
      if (bars.length === rec.barCount && rec.lastT === lastT) {
        // Same-bar tick: never feed a newer-t candle here — a new bar is a
        // commit below, keeping the snapshot valid.
        if (rec.lastBarSig !== sig) {
          rec.lastBarSig = sig;
          streamPost({ t: 'feed', sid: sKey, bars: streamBarsOf(bars).slice(-1) });
        }
        return true;
      }
      if (STREAM_COMMIT && bars.length > rec.barCount && rec.firstT === firstT) {
        // Commit: closed bars appended, same window start. Feed the new bars
        // plus the previously forming one (its final values) — the slice's
        // order is update-then-append, exactly what the engine applies.
        streamPost({ t: 'feed', sid: sKey, bars: streamBarsOf(bars).slice(rec.barCount - 1) });
        rec.barCount = bars.length; rec.lastT = lastT; rec.lastBarSig = sig;
        return true;
      }
      rec.barCount = bars.length; rec.firstT = firstT; rec.lastT = lastT;
      rec.inputsJSON = inputsJSON; rec.resolution = resolution;
      rec.completedFor = null; rec.lastBarSig = sig;
      streamAnnounceLoading(rec, plan, quiet);
      streamPost({ t: 'restart', sid: sKey, slug: pe.src, symbol: symbolOfCtx(ctx), inputs: plan.inputs || {}, resolution: resolution, bars: streamBarsOf(bars) });
      return true;
    }

    function streamFallbackLegacy(sKey, session, parentKey, quiet) {
      var item = localStudies.get(sKey);
      if (!item) return;
      var ctx = localStudyContext(session, parentKey);
      if (!ctx) return;
      var plan = { ws: item.ws, session: session, studyId: sKey.slice(String(session).length + 1),
        turnaround: item.turnaround, parentKey: parentKey, script: item.script,
        inputs: item.resolvedInputs || item.inputs, engineId: item.engineId,
        seriesVer: seriesVersion.get(key(session, parentKey)) || 's1' };
      plan.key = plan.seriesVer + '_' + plan.turnaround;
      runLocalStudyLegacy(plan, ctx, quiet);
    }

    function handleStreamEvent(d) {
      var sKey = d.sid;
      if (d.t === 'restart') {
        // Worker-side safety valve (long live session): reopen fresh.
        streamPost({ t: 'open', sid: sKey, slug: d.slug, symbol: d.symbol || null, inputs: d.inputs || {}, resolution: d.resolution || '1', bars: d.bars || [] });
        return;
      }
      if (d.t === 'error') {
        warn('pine stream error ' + sKey + ': ' + (d.error || ''));
        var rec = pineStreams.get(sKey);
        pineStreamDead.add(sKey);
        streamPost({ t: 'close', sid: sKey });
        pineStreams.delete(sKey);
        if (rec) streamFallbackLegacy(sKey, rec.session, rec.parentKey, false);
        return;
      }
      if (d.t !== 'rows') return;
      var rec2 = pineStreams.get(sKey);
      if (!rec2) { streamPost({ t: 'close', sid: sKey }); return; }
      // A cached draw answered without starting a stream: the next bar change
      // must open one (see syncStream).
      if (d.cached) rec2.cachedDraw = true;
      var item = localStudies.get(sKey);
      if (!item) { streamPost({ t: 'close', sid: sKey }); pineStreams.delete(sKey); return; }
      var session = rec2.session, parentKey = rec2.parentKey;
      var ctx = localStudyContext(session, parentKey);
      if (!ctx) return;
      var studyId = sKey.slice(String(session).length + 1);
      var keyv = (seriesVersion.get(key(session, parentKey)) || 's1') + '_' + item.turnaround;
      // Map engine-time rows onto the chart's current bar indexes. Rows whose
      // bar fell out of the captured history (bar set just reset) are dropped;
      // the stream restarts on the next sync and rebuilds against fresh bars.
      var st = [];
      var rows = d.rows || [];
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        if (!Array.isArray(row) || row.length < 1) continue;
        var ci = ctx.indexByTime.get(row[0]);
        if (ci === undefined) continue;
        st.push({ i: ci, v: row });
      }
      var ns = { d: '', indexes: [] };
      if (d.wire) {
        var indexes = [];
        for (var bi = 0; bi < ctx.bars.length; bi++) {
          var gi = ctx.indexByTime.get(ctx.bars[bi].t);
          indexes.push(gi === undefined ? -2000000 : gi);
        }
        ns = { d: JSON.stringify({ graphicsCmds: d.wire }), indexes: indexes };
      }
      if (st.length || ns.d) {
        var nodes = {}; nodes[studyId] = { node: 'local-' + studyId, ns: ns, st: st, t: keyv };
        try { item.ws.__inject({ m: 'du', p: [session, nodes] }); } catch (e) {}
      }
      // study_completed once per turnaround so the legend stops spinning.
      if (rec2.completedFor !== keyv) {
        rec2.completedFor = keyv; rec2.completedAt = Date.now();
        try { item.ws.__inject({ m: 'study_completed', p: [session, studyId, keyv] }); } catch (e) {}
        log('stream rows ' + studyId + ' ' + rec2.slug + ' points=' + st.length + (d.done ? ' live' : '') + (d.timing ? ' timing=' + JSON.stringify(d.timing) : ''));
        try { (window.__LOCAL_ENGINE__.results = window.__LOCAL_ENGINE__.results || []).push({ id: studyId, kind: 'stream', engineId: item.engineId, points: st.length, graphics: !!d.wire, live: !!d.done }); } catch (eR) {}
      }
    }

    function closeStream(sKey) {
      var rec = pineStreams.get(sKey);
      if (rec) { streamPost({ t: 'close', sid: sKey }); pineStreams.delete(sKey); }
    }

    function runLocalStudy(plan, ctx, quiet) {
      var pe = pinetsById[plan.engineId];
      if (pe && !pineStreamDead.has(key(plan.session, plan.studyId))) {
        var r = syncStream(plan, ctx, pe, quiet);
        // 'defer': the stream waits for the symbol resolve; a legacy run now
        // would pay a full Pine recompute with a placeholder ticker and drop
        // the study cache, only to be redone a moment later.
        if (r === true || r === 'defer') return;
      }
      runLocalStudyLegacy(plan, ctx, quiet);
    }

    function runLocalStudyLegacy(plan, ctx, quiet) {
      var ws = plan.ws, session = plan.session, studyId = plan.studyId, keyv = plan.key;
      // `quiet` = live/pan recompute of an already-added study. These fire ~2x per
      // second; `study_loading` makes the legend flash its three-dot loading
      // spinner every time, which reads as a permanently "loading" indicator.
      // Only the initial computation announces loading; recomputes just push data.
      if (!quiet) { try { ws.__inject({ m: 'study_loading', p: [session, studyId, keyv] }); } catch (e) {} }
      engine.computeStudy({ engineId: plan.engineId, inputs: plan.inputs, resolution: ctx.resolution, symbolInfo: ctx.symbolInfo, bars: ctx.bars })
        .then(function (series) {
          var st = [];
          if (Array.isArray(series)) {
            for (var i = 0; i < series.length; i++) {
              var pt = series[i];
              if (!pt || !Array.isArray(pt.value)) continue;
              var ci = ctx.indexByTime.get(pt.value[0]);
              if (ci === undefined) continue;
              st.push({ i: ci, v: pt.value });
            }
          }
          var wire = (series && series.pinets && series.pinetsWire) || null;
          var ns = null;
          if (wire) {
            // Graphics commands are keyed by bar ordinal into this `indexes`
            // array; hand the chart every loaded bar's global timePointIndex,
            // exactly like the server's non-series producer (Si()).
            var indexes = [];
            for (var bi = 0; bi < ctx.bars.length; bi++) {
              var gi = ctx.indexByTime.get(ctx.bars[bi].t);
              indexes.push(gi === undefined ? -2000000 : gi);
            }
            ns = { d: JSON.stringify({ graphicsCmds: wire }), indexes: indexes };
          }
          if (!ns && !st.length && series && !series.pinets) {
            // Non-series native-engine payload (volume profiles, sessions) that
            // the captured worker carries in `nonseries`.
            var src = (engine.lastNode && engine.lastNode.nonseries) || null;
            if (src && src.d) ns = { d: src.d, indexes: src.indexes || [] };
          }
          if (st.length || (ns && ns.d)) {
            var nodes = {}; nodes[studyId] = { node: 'local-' + studyId, ns: ns || { d: '', indexes: [] }, st: st, t: keyv };
            try { ws.__inject({ m: 'du', p: [session, nodes] }); } catch (e) {}
            log('study done ' + studyId + ' ' + plan.engineId + ' points=' + st.length + (ns ? ' graphics' : ''));
            try { (window.__LOCAL_ENGINE__.results = window.__LOCAL_ENGINE__.results || []).push({ id: studyId, kind: 'done', engineId: plan.engineId, points: st.length, graphics: !!ns }); } catch (eR) {}
          } else {
            log('study empty ' + studyId + ' ' + plan.engineId);
            try { (window.__LOCAL_ENGINE__.results = window.__LOCAL_ENGINE__.results || []).push({ id: studyId, kind: 'empty', engineId: plan.engineId }); } catch (eR2) {}
          }
          try { ws.__inject({ m: 'study_completed', p: [session, studyId, keyv] }); } catch (e) {}
        })
        .catch(function (e) {
          warn('study fail ' + studyId + ' ' + plan.engineId + ': ' + (e && e.message));
          try { ws.__inject({ m: 'study_completed', p: [session, studyId, keyv] }); } catch (e2) {}
        });
    }

    function flushPendingStudies() {
      if (!pendingStudies.size) return;
      var now = Date.now();
      var done = [], timedOut = [];
      pendingStudies.forEach(function (item, k) {
        var ctx = localStudyContext(item.plan.session, item.plan.parentKey);
        if (ctx) {
          var plan = item.plan;
          plan.seriesVer = seriesVersion.get(key(plan.session, plan.parentKey)) || plan.seriesVer || 's1';
          plan.key = plan.seriesVer + '_' + plan.turnaround;
          runLocalStudy(plan, ctx);
          done.push(k);
          return;
        }
        // Safety net: if no bars ever materialise for this series, settle the
        // study locally rather than let it sit in loading forever. The legend
        // then stops spinning; the study simply renders empty.
        if (now - (item.since || now) > 12000) {
          var pl = item.plan;
          var kv = (seriesVersion.get(key(pl.session, pl.parentKey)) || pl.seriesVer || 's1') + '_' + pl.turnaround;
          try { item.ws.__inject({ m: 'study_loading', p: [pl.session, pl.studyId, kv] }); } catch (e0) {}
          try { item.ws.__inject({ m: 'study_completed', p: [pl.session, pl.studyId, kv] }); } catch (e1) {}
          try { (window.__LOCAL_ENGINE__.results = window.__LOCAL_ENGINE__.results || []).push({ id: pl.studyId, kind: 'empty', engineId: pl.engineId, timedOut: true }); } catch (e2) {}
          log('pending timeout ' + pl.studyId + ' ' + pl.engineId);
          timedOut.push(k);
        }
      });
      for (var i = 0; i < done.length; i++) pendingStudies.delete(done[i]);
      for (var t = 0; t < timedOut.length; t++) pendingStudies.delete(timedOut[t]);
    }
    setInterval(flushPendingStudies, 400);

    // ------------------------------------------------------------------ stuck-stub settle
    // Layout-restored studies are mounted as `StudyStub`s: the chart model waits
    // for their metaInfo (from studies_metadata / studyMetaInfoRepository) and,
    // when that never resolves, the stub sits in status Loading forever -- the
    // legend spins and the study never draws. We cannot force the app's own
    // resolution path from here, but we can settle the status so nothing is
    // stuck "loading" indefinitely. Only real stubs are touched, and only after a
    // grace period, so a study that resolves normally is unaffected.
    setInterval(function () {
      try {
        var api = window.TradingViewApi;
        var chart = api && api.activeChart && api.activeChart();
        var model = chart && chart._chartWidget && chart._chartWidget.model();
        if (!model || typeof model.dataSources !== 'function') return;
        var ds = model.dataSources() || [];
        var now = Date.now();
        for (var i = 0; i < ds.length; i++) {
          var d = ds[i];
          if (!d) continue;
          // StudyStub shape: exposes getDescriptor + setMetaInfo, and has not
          // been replaced by a real study yet.
          if (typeof d.getDescriptor !== 'function' || typeof d.setMetaInfo !== 'function') continue;
          if (typeof d.status !== 'function' || typeof d.setStatus !== 'function') continue;
          var st;
          try { st = d.status(); } catch (e0) { continue; }
          if (!st || st.type !== 1) continue;               // StudyStatusType.Loading
          var since = st.startTime || now;
          if (now - since < 10000) continue;                // grace
          try {
            d.setStatus({ type: 2 });                       // StudyStatusType.Completed
            log('stub settled ' + (d.id ? d.id() : '?'));
          } catch (e1) {}
        }
      } catch (e) {}
    }, 1500);

    // Recompute the studies that belong to a series whenever its loaded bar
    // range grows (older candles scrolled in, or a new live bar) OR the newest
    // bar's values change (the live candle updating tick by tick). Debounced so
    // a burst of history frames triggers one recompute; results are injected
    // for the same study ids so the chart's indicators extend automatically.
    // This is a throttle, not a reset-on-every-message debounce: if data keeps
    // arriving we still recompute on a steady cadence instead of starving.
    function scheduleRecompute(session, parentKey, priority) {
      var hk = key(session, parentKey);
      if (recomputeTimers.get(hk)) { if (priority) recomputeDirty.set(hk, true); return; }
      // Leading-edge throttle: respond right away when idle, but never more than
      // ~2 recomputes/second for a series, so live ticks feel instant without
      // spawning a worker on every single frame. Prepend/history-load events
      // arrive with priority=true and skip the remaining delay.
      var since = Date.now() - (lastRecompute.get(hk) || 0);
      var delay = priority ? 0 : Math.max(0, 500 - since);
      recomputeTimers.set(hk, setTimeout(function () {
        recomputeTimers.delete(hk);
        lastRecompute.set(hk, Date.now());
        recomputeParent(session, parentKey);
        if (recomputeDirty.get(hk)) { recomputeDirty.delete(hk); scheduleRecompute(session, parentKey); }
      }, delay));
    }
    // Drop everything captured for a series id. The app reuses the same series
    // id when the symbol, resolution or other series property changes
    // (modify_series), so without this the map accumulates bars from several
    // symbols/timeframes under one key; localStudyContext then feeds the engine
    // a mix of unrelated prices and intervals and the study renders as garbage
    // (spaghetti lines, huge histogram blocks). Clearing forces a fresh capture.
    function resetSeries(session, parentKey) {
      var hk = key(session, parentKey);
      history.delete(hk);
      histSize.delete(hk);
      lastBarSig.delete(hk);
      recomputeDirty.delete(hk);
      var t = recomputeTimers.get(hk);
      if (t) { clearTimeout(t); recomputeTimers.delete(hk); }
      // Studies computed over this series must rebuild against the new bars.
      var sp = String(session) + '|';
      var dels = [];
      pineStreams.forEach(function (r, k) { if (k.indexOf(sp) === 0 && r.parentKey === parentKey) dels.push(k); });
      for (var i = 0; i < dels.length; i++) closeStream(dels[i]);
    }
    function clearSessionHistory(session) {
      var prefix = String(session) + '|';
      var dels = [];
      history.forEach(function (m, k) { if (k.indexOf(prefix) === 0) dels.push(k); });
      for (var i = 0; i < dels.length; i++) {
        history.delete(dels[i]);
        histSize.delete(dels[i]);
        lastBarSig.delete(dels[i]);
        recomputeDirty.delete(dels[i]);
        var t = recomputeTimers.get(dels[i]);
        if (t) { clearTimeout(t); recomputeTimers.delete(dels[i]); }
      }
      var sDels = [];
      pineStreams.forEach(function (r, k) { if (k.indexOf(prefix) === 0) sDels.push(k); });
      for (var j = 0; j < sDels.length; j++) closeStream(sDels[j]);
    }
    // Older-history loads shift every bar index (index_diff [[old,new],...]).
    // Apply the same shift to our captured entries, else injected study values
    // keep pointing at pre-shift candles and the indicator scatters when panning.
    function applyIndexDiff(session, diffs) {
      var map = new Map();
      for (var i = 0; i < diffs.length; i++) {
        var d = diffs[i];
        if (Array.isArray(d) && d.length >= 2) map.set(d[0], d[1]);
        else if (d && typeof d === 'object' && 'old' in d) map.set(d.old, d.new);
      }
      if (!map.size) return;
      var prefix = String(session) + '|';
      history.forEach(function (m, k) {
        if (k.indexOf(prefix) !== 0) return;
        m.forEach(function (e) { if (e && typeof e.i === 'number' && map.has(e.i)) e.i = map.get(e.i); });
      });
    }
    function recomputeParent(session, parentKey) {
      var ctx = localStudyContext(session, parentKey);
      if (!ctx) return;
      var prefix = session + '|';
      localStudies.forEach(function (item, sKey) {
        if (sKey.indexOf(prefix) !== 0) return;
        if (item.parentKey !== parentKey || !item.engineId) return;
        var studyId = sKey.slice(prefix.length);
        var plan = { ws: item.ws, session: session, studyId: studyId,
          turnaround: item.turnaround, parentKey: parentKey, script: item.script,
          inputs: item.resolvedInputs || item.inputs, engineId: item.engineId,
          seriesVer: seriesVersion.get(key(session, parentKey)) || 's1' };
        plan.key = plan.seriesVer + '_' + plan.turnaround;
        runLocalStudy(plan, ctx, true);
      });
    }

    // ------------------------------------------------------------------ outgoing interception
    function handleOutgoing(ws, obj) {
      var m = obj.m, p = obj.p;
      if (!m || !Array.isArray(p)) return false;
      if (m === 'resolve_symbol' && p.length >= 3) return false;
      if ((m === 'create_series' || m === 'modify_series') && p.length >= 5) {
        var sk2 = key(p[0], p[1]);
        var prevMeta = seriesMeta.get(sk2);
        var prevVer = seriesVersion.get(sk2);
        var dataChanged = !prevMeta || prevMeta.symbolId !== p[3] || prevMeta.resolution !== p[4] || prevVer !== p[2];
        seriesVersion.set(sk2, p[2]);
        seriesMeta.set(sk2, { resolution: p[4], symbolId: p[3] });
        // A (re)created series starts a brand-new bar set: discard anything
        // captured under this id before, so a symbol/timeframe change never
        // leaves the engine computing over a mix of old and new bars. Only do
        // this when the data actually changed, so a redundant modify_series
        // cannot blank a series that keeps its bars.
        if (dataChanged) resetSeries(p[0], p[1]);
        return false;
      }
      if (m === 'create_study' || m === 'modify_study' || m === 'remove_study') {
        if (!engineReady) { pendingOutgoing.push({ ws: ws, obj: obj, p: p }); return true; }
        return routeStudy(ws, obj, p);
      }
      return false;
    }

    // ------------------------------------------------------------------ incoming capture
    function captureIncoming(ws, data) {
      var bodies = splitFrames(data);
      if (!bodies) return;
      for (var i = 0; i < bodies.length; i++) {
        var b = bodies[i], obj = null;
        try { obj = JSON.parse(b); } catch (e) { continue; }
        if (!obj || !obj.m) continue;
        var m = obj.m, p = obj.p;
        if (m === 'timescale_update' || m === 'du') {
          if (!Array.isArray(p) || p.length < 2 || !p[1] || typeof p[1] !== 'object') continue;
          var session = p[0], objects = p[1];
          var didDiff = false;
          // A timescale_update carries the chart's changeset: `clear` means all
          // source data was dropped, `index_diff` is the old->new index shift
          // applied to every series (and study) when older bars are prepended.
          if (m === 'timescale_update' && p[2] && typeof p[2] === 'object') {
            var cs = p[2];
            if (cs.clear) clearSessionHistory(session);
            if (Array.isArray(cs.index_diff) && cs.index_diff.length) {
              applyIndexDiff(session, cs.index_diff);
              didDiff = true;
            }
          }
          for (var sKey in objects) {
            if (!Object.prototype.hasOwnProperty.call(objects, sKey)) continue;
            var node = objects[sKey];
            if (!node || !Array.isArray(node.s) || !node.s.length) continue;
            var hk = key(session, sKey);
            var h = history.get(hk);
            if (!h) { h = new Map(); history.set(hk, h); }
            for (var j = 0; j < node.s.length; j++) {
              var e = node.s[j];
              if (e && Array.isArray(e.v) && typeof e.v[0] === 'number') h.set(e.v[0], e);
            }
            var prevSize = histSize.get(hk) || 0;
            var grew = h.size > prevSize;
            if (grew) histSize.set(hk, h.size);
            // Track the newest bar. The live candle keeps the same timestamp but
            // its values change on every tick, so the bar count never grows for
            // those in-place updates; without watching the value signature an
            // indicator would only refresh once a candle closes. Recompute on
            // either growth (new/older bars) or a change to the newest bar.
            var maxT = -Infinity, maxE = null;
            for (var k2 = 0; k2 < node.s.length; k2++) {
              var e2 = node.s[k2];
              if (e2 && Array.isArray(e2.v) && typeof e2.v[0] === 'number' && e2.v[0] > maxT) { maxT = e2.v[0]; maxE = e2; }
            }
            var changed = false;
            if (maxE) {
              var prevSig = lastBarSig.get(hk) || null;
              var sig = maxE.v.join(',');
              if (!prevSig || maxT > prevSig.t) changed = true;
              else if (maxT === prevSig.t && sig !== prevSig.sig) changed = true;
              if (!prevSig || maxT >= prevSig.t) lastBarSig.set(hk, { t: maxT, sig: sig });
            }
            if ((grew || changed) && localStudies.size) {
              // A prepend (older bars, newest bar time unchanged) restructures the
              // bar set: restart studies at once instead of waiting out the live
              // recompute throttle, which added up to 500ms to every scroll-back.
              var isPrepend = grew && prevSig && maxT <= prevSig.t;
              scheduleRecompute(session, sKey, isPrepend);
            }
          }
          if (didDiff && localStudies.size) {
            for (var dk in objects) if (Object.prototype.hasOwnProperty.call(objects, dk)) scheduleRecompute(session, dk, true);
          }
        } else if (m === 'clear_data' && Array.isArray(p)) {
          if (typeof p[1] === 'string') resetSeries(p[0], p[1]);
          else clearSessionHistory(p[0]);
        } else if (m === 'symbol_resolved' && Array.isArray(p) && p.length >= 3 && p[2] && typeof p[2] === 'object') {
          var symKey = key(p[0], p[1]);
          var prevSym = symbols.get(symKey);
          var prevTk = prevSym && (prevSym.name || prevSym.full_name || prevSym.ticker);
          var nextTk = p[2].name || p[2].full_name || p[2].ticker;
          symbols.set(symKey, p[2]);
          // The app reuses one symbol id when a series switches instrument.
          // Bars captured before the new resolution are the old ticker's, so a
          // study computed over them draws at the wrong price level for good.
          if (prevTk && nextTk && prevTk !== nextTk) {
            var symPrefix = String(p[0]) + '|';
            var staleSeries = [];
            seriesMeta.forEach(function (sm, sk) {
              if (sk.indexOf(symPrefix) === 0 && sm && sm.symbolId === p[1]) staleSeries.push(sk);
            });
            for (var di = 0; di < staleSeries.length; di++) resetSeries(p[0], staleSeries[di].slice(symPrefix.length));
          }
        }
        if (m === 'series_completed' || m === 'timescale_update') flushPendingStudies();
      }
    }

    // ------------------------------------------------------------------ WebSocket wrap
    var NativeWS = window.WebSocket;
    if (!NativeWS) return;
    var PROTO = NativeWS.prototype;

    function setupSocket(ws) {
      ws.__listeners = [];
      ws.__onmessage = null;
      var origOnMessageSet = Object.getOwnPropertyDescriptor(PROTO, 'onmessage');
      function dispatch(ev) {
        try { finish(ev); } catch (e) { warn('dispatch', e && e.message); }
      }
      function finish(ev) {
        captureIncoming(ws, ev.data);
        if (typeof ws.__onmessage === 'function') {
          try { ws.__onmessage.call(ws, ev); } catch (e) {
            warn('onmessage', e && e.message);
            if (!ws.__dbgTraced) { ws.__dbgTraced = 1; log('trace', (e && e.stack) || 'no-stack', 'frame:', String(ev && ev.data).slice(0, 300)); }
          }
        }
        for (var i = 0; i < ws.__listeners.length; i++) { try { ws.__listeners[i].call(ws, ev); } catch (e) {} }
      }
      if (origOnMessageSet && origOnMessageSet.set) origOnMessageSet.set.call(ws, dispatch);
      try {
        Object.defineProperty(ws, 'onmessage', {
          configurable: true, enumerable: true,
          get: function () { return ws.__onmessage; },
          set: function (fn) { ws.__onmessage = fn; },
        });
      } catch (e) {}
      ws.addEventListener = function (type, fn, opts) {
        if (type === 'message') { ws.__listeners.push(fn); return; }
        return PROTO.addEventListener.call(ws, type, fn, opts);
      };
      ws.removeEventListener = function (type, fn, opts) {
        if (type === 'message') { var i = ws.__listeners.indexOf(fn); if (i >= 0) ws.__listeners.splice(i, 1); return; }
        return PROTO.removeEventListener.call(ws, type, fn, opts);
      };
      ws.__inject = function (obj) {
        try { dispatch({ data: encodeFrame(JSON.stringify(obj)), type: 'message' }); } catch (e) {}
      };
      ws.send = function (data) {
        try {
          var bodies = splitFrames(data);
          if (!bodies) { PROTO.send.call(ws, data); return; }
          var out = [];
          for (var i = 0; i < bodies.length; i++) {
            var body = bodies[i], obj = null, swallowed = false;
            try { obj = JSON.parse(body); } catch (e) {}
            if (obj && obj.m) swallowed = handleOutgoing(ws, obj);
            if (!swallowed) out.push(body);
          }
          if (!out.length) return;
          PROTO.send.call(ws, encodeFrames(out));
        } catch (e) {
          warn('send', e && e.message);
          try { PROTO.send.call(ws, data); } catch (e2) {}
        }
      };
    }

    // The pushstream (`/message-pipe...`) terminates at the local wsproxy, which
    // accepts the upgrade and registers the socket so serve.js can fan alert
    // pushes (alerts_created/updated/deleted, alert_fired) back to this page.
    // It must therefore be a REAL socket. The old silent stub kept the page out
    // of that registry, so every create/stop/restart/delete/fire applied on the
    // server but never reached the alerts UI, which made the feature look dead.
    // Keep only the host rewrite below so no socket leaves the machine.
    function LocalWebSocket(url, protocols) {
      // Safety net: no TradingView data socket may leave the machine. The server
      // rewrites the known data hosts, but if any bundled code still targets a
      // *.tradingview.com socket host, repoint it at the local proxy instead of
      // letting it fail and re-connect in a tight loop.
      if (typeof url === 'string' &&
          /^wss?:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.tradingview\.com/i.test(url)) {
        var host = String(window.WEBSOCKET_HOST || '').replace(/^wss?:\/\//, '');
        if (host) url = url.replace(/^wss?:\/\/[^/]+/i, 'ws://' + host);
      }
      var ws = (protocols === undefined) ? new NativeWS(url) : new NativeWS(url, protocols);
      try { setupSocket(ws); } catch (e) { warn('setup', e && e.message); }
      return ws;
    }
    LocalWebSocket.prototype = PROTO;
    ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach(function (k) { LocalWebSocket[k] = NativeWS[k]; });
    window.WebSocket = LocalWebSocket;

    // The pushstream also has an EventSource transport (`/message-pipe-es`).
    // The client picks it when the eventsource feature flag is on (the mirror
    // forces every flag on), but the local proxy speaks WebSocket, not SSE, and
    // the URL it derives has a ws:// scheme that EventSource refuses. Bridge it:
    // open a real WebSocket to the wsproxy /message-pipe endpoint and surface
    // its frames through the EventSource API the transport expects. A silent
    // stub here drops every alert push (create/stop/restart/delete/fire) again.
    (function () {
      var NativeES = window.EventSource;
      if (!NativeES) return;
      function BridgeES(url, opts) {
        this.url = url;
        this.readyState = 0;                 // CONNECTING
        this.withCredentials = !!(opts && opts.withCredentials);
        this.onopen = null; this.onmessage = null; this.onerror = null;
        this._sil = [];
        // wsproxy terminates /message-pipe*; keep the channel path the client
        // built, but on the WebSocket urlPath.
        var wsUrl = String(url).replace('message-pipe-es', 'message-pipe-ws');
        try {
          this._ws = new NativeWS(wsUrl);
        } catch (e) {
          this.readyState = 2;
          var self = this;
          setTimeout(function () { self._fire('error', { type: 'error', target: self }); }, 0);
          return;
        }
        var self2 = this;
        function relay(type) {
          return function (ev) {
            if (type === 'open') self2.readyState = 1;
            else if (type === 'close') self2.readyState = 2;
            self2._fire(type, ev);
          };
        }
        this._ws.onopen = relay('open');
        this._ws.onmessage = relay('message');
        this._ws.onclose = relay('close');
        this._ws.onerror = relay('error');
      }
      BridgeES.prototype._fire = function (type, ev) {
        var self = this;
        function emit(data) {
          var out = { type: type, target: self, data: data };
          if (type === 'close') out.eventPhase = 2;
          try { if (typeof self['on' + type] === 'function') self['on' + type].call(self, out); } catch (e) {}
          for (var i = 0; i < self._sil.length; i++) {
            if (self._sil[i].type === type) { try { self._sil[i].fn.call(self, out); } catch (e2) {} }
          }
        }
        if (type !== 'message') return emit(ev && ev.data);
        // wsproxy writes TradingView `~m~<len>~m~<json>` frames (the WebSocket
        // transport's wire format). The EventSource transport hands each `data`
        // straight to JSON.parse, so unwrap every frame and emit its JSON body.
        var frames = unwrapWallFrames(ev && ev.data);
        if (!frames.length) return emit(ev && ev.data);
        for (var k = 0; k < frames.length; k++) emit(normalizeFrame(frames[k]));
      };
      // The multiplexer dispatches on `text.channel` and hands `text.content` to
      // the channel handlers, while wsproxy's frame carries `text:{m,p}`. Wrap
      // the payload into the envelope the client expects (idempotent: an
      // already-nested text is left alone).
      function normalizeFrame(body) {
        try {
          var o = JSON.parse(body);
          if (o && o.text && typeof o.text === 'object' && !o.text.content) {
            o.text = { channel: o.channel, content: o.text };
            return JSON.stringify(o);
          }
        } catch (e) {}
        return body;
      }
      function unwrapWallFrames(raw) {
        var out = [];
        if (typeof raw !== 'string') return out;
        var i = 0;
        while (i < raw.length) {
          if (raw.substring(i, i + 3) !== '~m~') break;
          var j = raw.indexOf('~m~', i + 3);
          if (j < 0) break;
          var len = parseInt(raw.substring(i + 3, j), 10);
          if (!isFinite(len) || len < 0) break;
          out.push(raw.substr(j + 3, len));
          i = j + 3 + len;
        }
        return out;
      }
      BridgeES.prototype.close = function () { this.readyState = 2; try { if (this._ws) this._ws.close(); } catch (e) {} };
      BridgeES.prototype.addEventListener = function (type, fn) { this._sil.push({ type: type, fn: fn }); };
      BridgeES.prototype.removeEventListener = function (type, fn) {
        for (var i = 0; i < this._sil.length; i++) { if (this._sil[i].fn === fn && this._sil[i].type === type) { this._sil.splice(i, 1); return; } }
      };
      function LocalEventSource(url, opts) {
        if (typeof url === 'string' && url.indexOf('message-pipe') >= 0) return new BridgeES(url, opts);
        return new NativeES(url, opts);
      }
      LocalEventSource.CONNECTING = 0; LocalEventSource.OPEN = 1; LocalEventSource.CLOSED = 2;
      window.EventSource = LocalEventSource;
    })();

    // Debug handle: enumerate engine capabilities from the console
    // (window.__LOCAL_ENGINE__.metaById.keys()).
    window.__LOCAL_ENGINE__ = engine;
    try { engine.build = 'pinets-0.13.1'; } catch (eB) {}
    try { engine.__pineMetas = pineMetas; } catch (eB3) {}
    try { engine.__pinetsById = pinetsById; } catch (eP) {}
    try { engine.__runLocalStudy = runLocalStudy; } catch (eR) {}
    try { engine.stdToEngine = STD_TO_ENGINE; } catch (eX) {}
    try { engine.__history = history; engine.__localStudyContext = localStudyContext; engine.__seriesMeta = seriesMeta; engine.__historyTicker = historyTicker; } catch (eX2) {}
    try { engine.pineStreams = pineStreams; engine.pineStreamDead = pineStreamDead; } catch (eS) {}

    // ------------------------------------------------------------ alerts push channel
    // The alerts client only calls multiplexer.on("pricealerts") -- it never
    // calls addChannel and never opens the transport. On the real site another
    // module subscribes the channel; here nothing does, so the pushstream stays
    // Closed and every alert push (alerts_created / alerts_updated /
    // alerts_deleted / alert_fired) is dropped. The alerts UI ignores the HTTP
    // reply and paints only from push, so without this every create / stop /
    // restart / delete / fire looks dead. Subscribe the channel and connect.
    // The singleton lives behind the webpack runtime, reachable by pushing a
    // no-op chunk to capture __webpack_require__.
    (function () {
      var MUX_MODULE = 829296;   // bundle 29296: pushStreamMultiplexer
      var req = null;
      var tries = 0;
      function requireTv() {
        if (req) return req;
        try {
          window.webpackChunktradingview.push(
            [[Math.floor(Math.random() * 1e9) + 7], {}, function (r) { req = r; }]
          );
        } catch (e) {}
        return req;
      }
      function subscribe() {
        tries++;
        var r = requireTv();
        var mux = null;
        try { mux = r && r(MUX_MODULE).pushStreamMultiplexer; } catch (e) {}
        if (mux) {
          var ps = null;
          try { ps = mux.pushStream(); } catch (e) { ps = null; }   // non-owner tab
          if (ps) {
            var channels = [];
            var status = -1;
            try { channels = ps.getChannels() || []; } catch (e) {}
            try { status = ps.connectionStatus().value(); } catch (e) {}
            if (channels.indexOf('pricealerts') < 0) {
              try { mux.addChannel('pricealerts'); } catch (e) {}
            }
            if (status === 0) {
              try { ps.connect(); } catch (e) {}
            }
            if (status === 2) { clearInterval(iv); return; }   // Open
          }
        }
        if (tries > 40) clearInterval(iv);   // give up after ~20 s
      }
      var iv = setInterval(subscribe, 500);
      subscribe();
    })();

    // ------------------------------------------------------------------ boot: study map
    fetch(CFG.studyMapUrl).then(function (r) { return r.json(); }).then(function (j) {
      studyMap = j || {}; log('study map loaded entries=' + Object.keys(studyMap).length);
    }).catch(function (e) { warn('study map load failed', e && e.message); });

    log('active');
    fetchStudyIndex();                 // fallback identity source for "STD;" studies
  } catch (e) {
    try { console.error('[local-engine] fatal', e); } catch (e2) {}
  }
})();
