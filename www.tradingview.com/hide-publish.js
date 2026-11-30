// hide-publish.js — remove TradingView's dead publish / snapshot rows.
//
// "Publish idea" / "Record video idea" / "Speak your mind" open the publish
// editor, which connects to ideas.tradingview.com and video-ideas.tradingview.com.
// Those hosts are not captured by the mirror, so the editor only ever hangs on
// "Connecting..." and can never complete. The snapshot menu's "Copy snapshot
// embed code" row is mislabeled "The Motley Fool code" in this captured build
// (locale id 186125) and also needs TradingView services. Hide the toolbar
// trigger and drop these dead menu rows so the UI has no dead ends. Injected
// into the chart page by patches.js (id="tv-hide-publish").
(function () {
  'use strict';

  var TRIGGER_LABEL = 'Share your idea with the trade community';
  var ROW_TEXTS = ['Publish idea', 'Record video idea', 'Speak your mind', 'The Motley Fool code'];
  var sweeping = false;

  function sweep() {
    if (sweeping) return; // re-entrancy guard: our own removals re-trigger the observer
    sweeping = true;
    try {
      // 1) Hide the toolbar trigger (the button and its menu wrapper).
      var labelled = document.querySelectorAll('[aria-label], [title]');
      for (var i = 0; i < labelled.length; i++) {
        var lbl = labelled[i].getAttribute('aria-label') || labelled[i].getAttribute('title') || '';
        if (lbl.indexOf(TRIGGER_LABEL) !== -1) {
          var wrap = labelled[i].closest('[class*="menuWrap"]') || labelled[i];
          wrap.style.display = 'none';
        }
      }

      // 2) Drop publish rows from any already-open menu.
      var nodes = document.querySelectorAll('[role="menuitem"], div, span, a, button');
      for (var j = 0; j < nodes.length; j++) {
        var el = nodes[j];
        if (el.childElementCount !== 0) continue; // leaf only, so we match the row label itself
        if (ROW_TEXTS.indexOf((el.textContent || '').trim()) === -1) continue;
        var row = el.closest('[role="menuitem"], [role="row"]') || el;
        if (row && row.parentNode) row.parentNode.removeChild(row);
      }
    } catch (e) {
      /* never break the page over this */
    }
    sweeping = false;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', sweep);
  } else {
    sweep();
  }

  try {
    new MutationObserver(sweep).observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) {
    /* no MutationObserver: the ready-state sweep already ran */
  }
})();

// --- snapshot share link ----------------------------------------------------
// "Copy link" copies the snapshot share url. patches.js rewrites the
// tradingview.com host to a root-relative path, so the clipboard would receive
// "/www.tradingview.com/x/<id>/" instead of a usable url. Rewrite it to the
// local mirror's /x/<id>/ page, which serve.js renders from the stored snapshot.
(function () {
  'use strict';

  var SHARE_PATH_RE = /^\/www\.tradingview\.com\/x\/([0-9a-zA-Z]{8,32})\/?$/;

  function absolutize(text) {
    var m = SHARE_PATH_RE.exec(String(text == null ? '' : text).trim());
    return m ? window.location.origin + '/x/' + m[1] + '/' : null;
  }

  var clip = navigator.clipboard;
  if (!clip || typeof clip.write !== 'function' || typeof ClipboardItem === 'undefined') return;

  var write = clip.write.bind(clip);
  try {
    clip.write = function (items) {
      try {
        var only = items && items.length === 1 ? items[0] : null;
        if (only && only.types && only.types.length === 1 && only.types[0] === 'text/plain') {
          return only.getType('text/plain').then(function (blob) {
            return blob.text();
          }).then(function (text) {
            var fixed = absolutize(text);
            if (!fixed) return write(items);
            return write([new ClipboardItem({ 'text/plain': new Blob([fixed], { type: 'text/plain' }) })]);
          }).catch(function () {
            return write(items);
          });
        }
      } catch (e) {
        /* fall through to the native write */
      }
      return write(items);
    };
  } catch (e) {
    /* clipboard.write is read-only here: leave it native */
  }

  if (typeof clip.writeText === 'function') {
    var writeText = clip.writeText.bind(clip);
    try {
      clip.writeText = function (text) {
        return writeText(absolutize(text) || text);
      };
    } catch (e) {
      /* clipboard.writeText is read-only here: leave it native */
    }
  }
})();
