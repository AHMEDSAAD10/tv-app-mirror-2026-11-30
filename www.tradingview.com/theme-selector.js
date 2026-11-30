/*
 * Local theme selector for the mirrored TradingView app.
 *
 * The stock app has a single "Dark theme" on/off switch in the account menu
 * that calls setTheme('dark'|'light'). That setter strips every `theme-*` class
 * except the active one, so extra themes cannot ride on a class. Instead the
 * purple variations key off a separate attribute, `data-tvtheme`, which
 * setTheme never touches. Each variation is the dark base plus that attribute;
 * theme-purple.css recolours the raw ramps per variation.
 *
 * This script:
 *   - replaces the "Dark theme" switch with a Dark / Light / <variations>
 *     dropdown (plus a "Manage themes…" entry),
 *   - remembers the choice in localStorage and re-applies it on load,
 *   - opens a small manager that lets the user keep or delete variations,
 *   - offers a "Create theme…" builder: two seed colours (base + accent,
 *     optional ring decoration) are expanded into the same ramps at runtime
 *     and stored as user themes in localStorage.
 */
(function () {
  'use strict';

  var KEY = 'tvx-theme';
  var DEL_KEY = 'tvx-theme-deleted';
  var CSS_HREF = '/www.tradingview.com/theme-purple.css';

  // id, label shown in menu, data-tvtheme attribute (null = plain base theme),
  // base = light|dark, swatch = preview colour for the manager.
  var THEMES = [
    { id: 'dark',   label: 'Dark',                    attr: null,      base: 'dark',  swatch: '#222222' },
    { id: 'light',  label: 'Light',                   attr: null,      base: 'light', swatch: '#ebebeb' },
    { id: 'purple', label: 'Purple (Private)',        attr: 'purple',  base: 'dark',  swatch: '#281732' },
    { id: 'tor',    label: 'Purple (Private with Tor)', attr: 'tor',   base: 'dark',  swatch: '#33233f' },
    { id: 'violet', label: 'Violet Mist',             attr: 'violet',  base: 'dark',  swatch: '#241a35' },
    { id: 'tor-ripple', label: 'Brave Tor Ripple',    attr: 'tor-ripple', base: 'dark', swatch: '#3a284f' },
    { id: 'tab-purple', label: 'Tab Purple',          attr: 'tab-purple', base: 'dark', swatch: '#3a284f' }
  ];

  /* ------------------------------------------------------ custom themes ---- */
  var CUSTOM_KEY = 'tvx-theme-customs';
  var CUSTOM_PREFIX = 'custom-';
  var CUSTOM_STYLE_ID = 'tvx-theme-custom-css';

  function customList() {
    var v = readJson(CUSTOM_KEY, []);
    if (!Array.isArray(v)) return [];
    return v.filter(function (t) {
      return t && typeof t.id === 'string' && typeof t.label === 'string';
    });
  }
  function saveCustomList(list) {
    try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(list)); } catch (e) {}
  }
  function customById(id) {
    var list = customList();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function hexToRgb(hex) {
    var m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return { r: 34, g: 21, b: 39 };
    var h = m[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
  }
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), h = 0, s = 0;
    var l = (max + min) / 2;
    if (max !== min) {
      var d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
      else if (max === g) h = ((b - r) / d + 2) * 60;
      else h = ((r - g) / d + 4) * 60;
    }
    return { h: h, s: s, l: l };
  }
  function hslToHex(h, s, l) {
    function f(n) {
      var k = (n + h / 30) % 12;
      var a = s * Math.min(l, 1 - l);
      var v = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      var c = Math.round(Math.max(0, Math.min(1, v)) * 255);
      return (c < 16 ? '0' : '') + c.toString(16);
    }
    return '#' + f(0) + f(8) + f(4);
  }

  // Lightness curves lifted from the hand-built purple ramps: the stock dark
  // ramp's lightness per step, so only hue/saturation move with the seed.
  var GRAY_STEPS = [50, 100, 150, 200, 250, 300, 350, 400, 450, 500, 550, 600, 650, 700, 750, 800, 850, 900, 950];
  var GRAY_L = [0.976, 0.949, 0.916, 0.867, 0.804, 0.733, 0.659, 0.582, 0.514, 0.447, 0.386, 0.329, 0.275, 0.224, 0.178, 0.143, 0.118, 0.094, 0.069];
  var ACCENT_KEYS = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', 'a100', 'a200', 'a400', 'a600', 'a700', 'a800', 'a900'];
  var ACCENT_L = { '50': 0.945, '100': 0.9, '200': 0.829, '300': 0.763, '400': 0.72, '500': 0.68, '600': 0.614, '700': 0.533, '800': 0.463, '900': 0.378, 'a100': 0.775, 'a200': 0.71, 'a400': 0.68, 'a600': 0.68, 'a700': 0.324, 'a800': 0.257, 'a900': 0.212 };

  function rampsFor(seedBase, seedAccent) {
    var b = hexToRgb(seedBase);
    var a = hexToRgb(seedAccent);
    var baseHsl = rgbToHsl(b.r, b.g, b.b);
    var accHsl = rgbToHsl(a.r, a.g, a.b);
    var gs = Math.min(0.32, baseHsl.s * 0.8);
    var grays = {}, accents = {}, i, k;
    for (i = 0; i < GRAY_STEPS.length; i++) grays[GRAY_STEPS[i]] = hslToHex(baseHsl.h, gs, GRAY_L[i]);
    for (i = 0; i < ACCENT_KEYS.length; i++) {
      k = ACCENT_KEYS[i];
      accents[k] = hslToHex(accHsl.h, 1, ACCENT_L[k]);
    }
    return { grays: grays, accents: accents, baseHsl: baseHsl, accHsl: accHsl };
  }

  function customCss(rec) {
    var sel = 'html[data-tvtheme="' + rec.id + '"]';
    var r = rampsFor(rec.base, rec.accent);
    var dark = hslToHex(r.baseHsl.h, Math.min(0.32, r.baseHsl.s * 0.8), 0.09);
    var lightish = hslToHex(r.baseHsl.h, Math.min(0.24, r.baseHsl.s * 0.6), 0.66);
    var out = sel + '{';
    out += '--color-black:' + hslToHex(r.baseHsl.h, Math.min(0.3, r.baseHsl.s * 0.6), 0.094) + ';';
    out += '--color-white:' + hslToHex(r.baseHsl.h, 0.08, 0.97) + ';';
    for (var k in r.accents) out += '--color-tv-blue-' + k + ':' + r.accents[k] + ';';
    out += '--color-accent-slider:' + r.accents.a200 + ';';
    out += '--color-background-glass-primary:' + dark + 'd9;';
    out += '--color-background-glass-secondary:' + dark + 'bf;';
    out += '--color-border-glass:' + lightish + '1a;';
    for (var i = 0; i < GRAY_STEPS.length; i++) out += '--color-cold-gray-' + GRAY_STEPS[i] + ':' + r.grays[GRAY_STEPS[i]] + ';';
    out += '}';
    out += sel + ' .chart-page{background-color:var(--color-cold-gray-800);}';
    if (rec.rings) {
      var rgb = hexToRgb(rec.ringColor || rec.accent);
      var p = 'rgba(' + rgb.r + ',' + rgb.g + ',' + rgb.b + ',';
      var g = 'radial-gradient(circle at 100% 0,transparent 0,transparent 46px,' + p + '0.55) 46px,' + p + '0.55) 49px,transparent 49px,' +
        'transparent 92px,' + p + '0.46) 92px,' + p + '0.46) 95px,transparent 95px,' +
        'transparent 140px,' + p + '0.36) 140px,' + p + '0.36) 143px,transparent 143px,' +
        'transparent 190px,' + p + '0.26) 190px,' + p + '0.26) 193px,transparent 193px,' +
        'transparent 242px,' + p + '0.17) 242px,' + p + '0.17) 245px,transparent 245px)';
      out += sel + ' body::after{content:"";position:fixed;top:0;right:0;width:560px;height:240px;pointer-events:none;z-index:5;' +
        'background-image:' + g + ';background-repeat:no-repeat;background-position:right top;background-size:560px 240px;' +
        '-webkit-mask-image:linear-gradient(180deg,#000 0,#000 58%,transparent 100%);mask-image:linear-gradient(180deg,#000 0,#000 58%,transparent 100%);}';
    }
    return out;
  }

  function setCustomStyle(css) {
    var el = document.getElementById(CUSTOM_STYLE_ID);
    if (!el) {
      el = document.createElement('style');
      el.id = CUSTOM_STYLE_ID;
      document.head.appendChild(el);
    }
    if (el.textContent !== css) el.textContent = css;
  }

  function byId(id) {
    for (var i = 0; i < THEMES.length; i++) if (THEMES[i].id === id) return THEMES[i];
    if (id && id.indexOf(CUSTOM_PREFIX) === 0) {
      var c = customById(id);
      if (c) return { id: c.id, label: c.label, attr: c.id, base: 'dark', swatch: c.base, custom: true };
    }
    return null;
  }
  function readJson(k, fallback) {
    try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? fallback : v; } catch (e) { return fallback; }
  }
  function stored() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function deletedIds() { var d = readJson(DEL_KEY, []); return Array.isArray(d) ? d : []; }
  function isDeleted(id) { return deletedIds().indexOf(id) !== -1; }
  function isFixedTheme(id) { return id === 'dark' || id === 'light'; }
  function setDeleted(ids) { try { localStorage.setItem(DEL_KEY, JSON.stringify(ids)); } catch (e) {} }

  function firstAvailable() {
    for (var i = 0; i < THEMES.length; i++) if (!isDeleted(THEMES[i].id)) return THEMES[i].id;
    return 'dark';
  }
  function current() {
    var v = stored();
    return byId(v) ? v : (document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
  }

  function ensureStylesheet() {
    if (document.getElementById('tvx-theme-css')) return;
    var link = document.createElement('link');
    link.id = 'tvx-theme-css';
    link.rel = 'stylesheet';
    link.href = CSS_HREF;
    document.head.appendChild(link);
  }

  function setBase(base) {
    var de = document.documentElement;
    Array.prototype.slice.call(de.classList).forEach(function (c) {
      if (c.indexOf('theme-') === 0) de.classList.remove(c);
    });
    de.classList.add('theme-' + base);
    de.setAttribute('data-theme', base);
  }

  function apply(id, persist) {
    var t = byId(id) || byId('dark');
    var de = document.documentElement;
    if (t.custom) setCustomStyle(customCss(customById(t.id) || t));
    setBase(t.base);
    if (t.attr) de.setAttribute('data-tvtheme', t.attr);
    else de.removeAttribute('data-tvtheme');
    if (persist !== false) { try { localStorage.setItem(KEY, t.id); } catch (e) {} }
    try { window.dispatchEvent(new Event('resize')); } catch (e) {}
  }

  /* ---------------------------------------------------- dropdown control ---- */
  function makeControl() {
    var wrap = document.createElement('div');
    wrap.className = 'tvx-theme-control';

    var sel = document.createElement('select');
    sel.className = 'tvx-theme-select';
    sel.setAttribute('aria-label', 'Theme');
    // Dark and Light are fixed stock themes: never deleted, always first.
    function plainOption(t) {
      var o = document.createElement('option');
      o.value = t.id; o.textContent = t.label;
      sel.appendChild(o);
    }
    plainOption(THEMES[0]);
    plainOption(THEMES[1]);
    // Everything else — the purple variations and user-created themes — sits
    // under the Custom category.
    var og = document.createElement('optgroup');
    og.label = 'Custom';
    THEMES.slice(2).forEach(function (t) {
      if (isDeleted(t.id)) return;
      var o = document.createElement('option');
      o.value = t.id; o.textContent = t.label;
      og.appendChild(o);
    });
    customList().forEach(function (t) {
      var o = document.createElement('option');
      o.value = t.id; o.textContent = t.label;
      og.appendChild(o);
    });
    sel.appendChild(og);
    var crt = document.createElement('option');
    crt.value = '__create__'; crt.textContent = 'Create theme…';
    sel.appendChild(crt);
    var mgr = document.createElement('option');
    mgr.value = '__manage__'; mgr.textContent = 'Manage themes…';
    sel.appendChild(mgr);

    var cur = current();
    sel.value = isDeleted(cur) || !byId(cur) ? firstAvailable() : cur;

    function resetSelection() {
      var v = current();
      sel.value = isDeleted(v) || !byId(v) ? firstAvailable() : v;
    }

    sel.addEventListener('change', function () {
      if (sel.value === '__manage__') {
        resetSelection();
        openManager();
        return;
      }
      if (sel.value === '__create__') {
        resetSelection();
        openCreator(null);
        return;
      }
      apply(sel.value, true);
    });

    ['click', 'mousedown', 'mouseup', 'pointerdown', 'keydown'].forEach(function (ev) {
      wrap.addEventListener(ev, function (e) { e.stopPropagation(); }, true);
    });

    wrap.appendChild(sel);
    return wrap;
  }

  function injectInMenu() {
    var spans = document.querySelectorAll('span[role="gridcell"]');
    for (var i = 0; i < spans.length; i++) {
      var span = spans[i];
      var txt = (span.textContent || '').trim();
      if (txt !== 'Dark theme' && txt !== 'Theme') continue;
      var row = span.closest('[data-role="menuitem"]') || span.closest('.buttonContent-VX4kpR9i');
      if (!row || row.querySelector('.tvx-theme-control')) continue;
      var slot = row.querySelector('.right-CGdjKa9Y .child-CGdjKa9Y') || row.querySelector('.right-CGdjKa9Y');
      if (!slot) continue;
      row.style.pointerEvents = 'none';
      var ctl = makeControl();
      ctl.style.pointerEvents = 'auto';
      slot.innerHTML = '';
      slot.appendChild(ctl);
      span.textContent = 'Theme';
    }
  }

  /* ----------------------------------------------------- theme manager ----- */
  var managerEl = null;

  function closeManager() {
    if (managerEl && managerEl.parentNode) managerEl.parentNode.removeChild(managerEl);
    managerEl = null;
  }

  function renderManager() {
    if (!managerEl) return;
    var list = managerEl.querySelector('.tvx-manager__list');
    list.innerHTML = '';
    // Fixed stock themes first: Dark and Light carry no delete/restore.
    THEMES.forEach(function (t) {
      var row = document.createElement('div');
      row.className = 'tvx-manager__row';

      var sw = document.createElement('span');
      sw.className = 'tvx-theme-swatch';
      sw.style.background = t.swatch;

      var name = document.createElement('span');
      name.className = 'tvx-manager__name' + (!isFixedTheme(t.id) && isDeleted(t.id) ? ' is-deleted' : '');
      name.textContent = t.label + (isFixedTheme(t.id) ? ' (built-in)' : '');

      row.appendChild(sw); row.appendChild(name);

      if (!isFixedTheme(t.id)) {
        var btn = document.createElement('button');
        btn.className = 'tvx-manager__btn';
        btn.textContent = isDeleted(t.id) ? 'Restore' : 'Delete';
        btn.addEventListener('click', function () {
          var ids = deletedIds();
          var idx = ids.indexOf(t.id);
          if (idx === -1) ids.push(t.id); else ids.splice(idx, 1);
          setDeleted(ids);
          if (isDeleted(current())) apply('dark', true);
          refreshControl();
          renderManager();
          injectInMenu();
        });
        row.appendChild(btn);
      }

      list.appendChild(row);
    });
    customList().forEach(function (t) {
      var row = document.createElement('div');
      row.className = 'tvx-manager__row';

      var sw = document.createElement('span');
      sw.className = 'tvx-theme-swatch';
      sw.style.background = t.base;

      var name = document.createElement('span');
      name.className = 'tvx-manager__name';
      name.textContent = t.label + ' (custom)';

      var edit = document.createElement('button');
      edit.className = 'tvx-manager__btn';
      edit.textContent = 'Edit';
      edit.addEventListener('click', function () {
        closeManager();
        openCreator(t.id);
      });

      var btn = document.createElement('button');
      btn.className = 'tvx-manager__btn';
      btn.textContent = 'Delete';
      btn.addEventListener('click', function () {
        var wasActive = current() === t.id;
        var list = customList();
        var next = [];
        for (var i = 0; i < list.length; i++) if (list[i].id !== t.id) next.push(list[i]);
        saveCustomList(next);
        if (wasActive) apply('dark', true);
        refreshControl();
        renderManager();
        injectInMenu();
      });

      row.appendChild(sw); row.appendChild(name); row.appendChild(edit); row.appendChild(btn);
      list.appendChild(row);
    });
  }

  function openManager() {
    closeManager();
    var backdrop = document.createElement('div');
    backdrop.className = 'tvx-manager-backdrop';
    backdrop.addEventListener('mousedown', function (e) {
      if (e.target === backdrop) closeManager();
    });

    var panel = document.createElement('div');
    panel.className = 'tvx-manager';

    var head = document.createElement('div');
    head.className = 'tvx-manager__head';
    var title = document.createElement('span');
    title.textContent = 'Themes';
    var x = document.createElement('button');
    x.className = 'tvx-manager__x';
    x.textContent = '\u00d7';
    x.addEventListener('click', closeManager);
    head.appendChild(title); head.appendChild(x);

    var list = document.createElement('div');
    list.className = 'tvx-manager__list';

    var foot = document.createElement('div');
    foot.className = 'tvx-manager__foot';
    var reset = document.createElement('button');
    reset.className = 'tvx-manager__btn';
    reset.textContent = 'Restore all';
    reset.addEventListener('click', function () {
      setDeleted([]);
      refreshControl();
      renderManager();
      injectInMenu();
    });
    var done = document.createElement('button');
    done.className = 'tvx-manager__btn';
    done.textContent = 'Done';
    done.addEventListener('click', closeManager);
    foot.appendChild(reset); foot.appendChild(done);

    panel.appendChild(head); panel.appendChild(list); panel.appendChild(foot);
    backdrop.appendChild(panel);
    document.body.appendChild(backdrop);
    managerEl = backdrop;
    renderManager();
  }

  /* ------------------------------------------- live control refresh helper - */
  function refreshControl() {
    var old = document.querySelector('.tvx-theme-control');
    if (old && old.parentNode) old.parentNode.removeChild(old);
  }

  /* -------------------------------------------------- custom theme creator -- */
  var creatorEl = null;

  function closeCreator() {
    if (creatorEl && creatorEl.parentNode) creatorEl.parentNode.removeChild(creatorEl);
    creatorEl = null;
  }

  function previewFromFields(rec) {
    setCustomStyle(customCss(rec));
    document.documentElement.setAttribute('data-tvtheme', rec.id);
    try { window.dispatchEvent(new Event('resize')); } catch (e) {}
  }

  function openCreator(editId) {
    closeCreator();
    closeManager();
    var editing = editId ? customById(editId) : null;
    var prevId = current();

    var backdrop = document.createElement('div');
    backdrop.className = 'tvx-creator-backdrop';
    backdrop.addEventListener('mousedown', function (e) {
      if (e.target === backdrop) cancel();
    });

    var panel = document.createElement('div');
    panel.className = 'tvx-creator';

    function row(labelText) {
      var r = document.createElement('div');
      r.className = 'tvx-creator__row';
      var l = document.createElement('span');
      l.className = 'tvx-creator__label';
      l.textContent = labelText;
      r.appendChild(l);
      panel.appendChild(r);
      return r;
    }

    var head = document.createElement('div');
    head.className = 'tvx-manager__head';
    var title = document.createElement('span');
    title.textContent = editing ? 'Edit theme' : 'Create theme';
    var x = document.createElement('button');
    x.className = 'tvx-manager__x';
    x.textContent = '\u00d7';
    x.addEventListener('click', function () { cancel(); });
    head.appendChild(title); head.appendChild(x);
    panel.appendChild(head);

    var nameIn = document.createElement('input');
    nameIn.type = 'text';
    nameIn.className = 'tvx-creator__name';
    nameIn.value = editing ? editing.label : 'My theme';
    row('Name').appendChild(nameIn);

    function colorPair(initial) {
      var wrap = document.createElement('span');
      wrap.className = 'tvx-creator__pair';
      var c = document.createElement('input');
      c.type = 'color'; c.className = 'tvx-creator__color'; c.value = initial;
      var t = document.createElement('input');
      t.type = 'text'; t.className = 'tvx-creator__hex'; t.value = initial;
      c.addEventListener('input', function () { t.value = c.value; preview(); });
      t.addEventListener('input', function () {
        var v = t.value.trim();
        if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) {
          c.value = v.length === 4 ? '#' + v[1] + v[1] + v[2] + v[2] + v[3] + v[3] : v;
          preview();
        }
      });
      wrap.appendChild(c); wrap.appendChild(t);
      return wrap;
    }

    var basePair = colorPair(editing ? editing.base : '#221527');
    row('Base colour').appendChild(basePair);

    var accPair = colorPair(editing ? editing.accent : '#7c5cff');
    row('Accent colour').appendChild(accPair);

    var foot = document.createElement('div');
    foot.className = 'tvx-manager__foot';
    var cancelBtn = document.createElement('button');
    cancelBtn.className = 'tvx-manager__btn';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', function () { cancel(); });
    var saveBtn = document.createElement('button');
    saveBtn.className = 'tvx-manager__btn';
    saveBtn.textContent = 'Save';
    saveBtn.addEventListener('click', function () { save(); });
    foot.appendChild(cancelBtn); foot.appendChild(saveBtn);
    panel.appendChild(foot);

    backdrop.appendChild(panel);
    document.body.appendChild(backdrop);
    creatorEl = backdrop;

    function read() {
      return {
        id: editing ? editing.id : 'custom-__preview',
        label: nameIn.value,
        base: basePair.lastChild.value,
        accent: accPair.lastChild.value
      };
    }
    function preview() {
      try { previewFromFields(read()); } catch (e) {}
    }
    function cancel() {
      apply(prevId, true);
      closeCreator();
    }
    function save() {
      var rec = read();
      var label = (rec.label || '').trim() || 'Custom theme';
      var slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'theme';
      var id = editing ? editing.id : CUSTOM_PREFIX + slug;
      if (!editing) {
        var n = 2;
        while (customById(id)) { id = CUSTOM_PREFIX + slug + '-' + n; n++; }
      }
      var list = customList();
      var rec2 = { id: id, label: label, base: rec.base, accent: rec.accent };
      var next = [];
      for (var i = 0; i < list.length; i++) if (list[i].id !== id) next.push(list[i]);
      next.push(rec2);
      saveCustomList(next);
      apply(id, true);
      refreshControl();
      injectInMenu();
      closeCreator();
    }

    preview();
  }

  /* ------------------------------------------------ keep purple base alive -- */
  function guard() {
    var id = stored();
    var t = byId(id);
    if (!t || !t.attr) return;
    var de = document.documentElement;
    if (de.getAttribute('data-tvtheme') !== t.attr ||
        de.getAttribute('data-theme') !== t.base ||
        !de.classList.contains('theme-' + t.base)) {
      apply(t.id, false);
    }
  }

  function boot() {
    ensureStylesheet();
    var id = stored();
    if (byId(id) && byId(id).attr) apply(id, false);

    var pending = false;
    new MutationObserver(function () {
      if (pending) return;
      pending = true;
      requestAnimationFrame(function () { pending = false; try { injectInMenu(); } catch (e) {} });
    }).observe(document.body, { childList: true, subtree: true });

    injectInMenu();

    new MutationObserver(guard).observe(document.documentElement, {
      attributes: true, attributeFilter: ['class', 'data-theme']
    });

    var ticks = 0;
    var timer = setInterval(function () {
      guard();
      if (++ticks > 20) clearInterval(timer);
    }, 250);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();