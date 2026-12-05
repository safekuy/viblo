// =====================================================================
// MONETAG POPUNDER — EARLY BOOTSTRAP (mobile fix)
// =====================================================================
// PROBLEM (why the popup never fired on mobile):
//
//   The tag used to be appended inside VideoPlayerPage's useEffect, i.e.
//   only AFTER:  HTML → JS bundle download → React hydrate → route #/v
//   mounts → effect fires → al5sm.com/tag.min.js download completes.
//
//   On desktop that whole chain usually finishes before the first click,
//   so the popunder triggered. On mobile the user taps play / taps a
//   "Video Link" button BEFORE the tag is loaded and has bound its click
//   listeners → the most valuable first click is missed → because Monetag
//   enforces a frequency cap (default 1 impression / 24h) the popup then
//   never appears for that visitor.
//
// FIX:
//   1. A tiny inline bootstrap <script> is baked into the static HTML
//      (rendered in layout.tsx <head>). It runs at HTML parse time — long
//      before any React code — and injects the Monetag tag immediately
//      whenever the current hash route is one of MONETAG_ARM_ROUTES.
//      It also re-checks on every `hashchange`, so the SPA flow
//      #/get → #/v is covered without a full page reload.
//   2. <link rel="preconnect"> to the tag domain speeds up the tag fetch
//      on slow mobile networks.
//   3. useMonetagPopunder() (MonetagPopunder.tsx) is kept as a runtime
//      fallback; it no-ops because it detects the tag already in the DOM.
//
// Settings live in src/lib/player/config.ts → PLAYER_CONFIG.monetag.
// =====================================================================

import { PLAYER_CONFIG } from "./config";

const esc = (v: string) => JSON.stringify(String(v));

/**
 * Builds the inline bootstrap script that is embedded verbatim into the
 * static HTML (<head>) at build time. Vanilla JS, zero dependencies.
 */
export function monetagBootstrapScript(): string {
  const m = PLAYER_CONFIG.monetag;

  // Kill-switch: no tag, no bootstrap.
  if (!m.enabled) {
    return "/* Monetag popunder disabled via PLAYER_CONFIG.monetag.enabled */";
  }

  const routes = JSON.stringify(m.armRoutes);
  const zone = esc(m.zone);
  const src = esc(m.src);

  return `(function () {
  "use strict";
  var ZONE = ${zone};
  var SRC = ${src};
  var ARM_ROUTES = ${routes};

  function currentRoute() {
    var h = window.location.hash || "";
    if (h.charAt(0) === "#") h = h.slice(1);
    var q = h.indexOf("?");
    var p = q >= 0 ? h.slice(0, q) : h;
    if (!p) p = "/";
    if (p.charAt(0) !== "/") p = "/" + p;
    return p;
  }

  function shouldArm() {
    return ARM_ROUTES.indexOf(currentRoute()) !== -1;
  }

  function inject() {
    if (window.__monetagInjected) return;
    if (document.querySelector('script[data-zone="' + ZONE + '"]')) {
      window.__monetagInjected = true;
      return;
    }
    // Same pattern as the official Monetag snippet: append to <body> when
    // available, otherwise to <html> (documentElement) — this bootstrap
    // runs from <head> before <body> exists on first parse.
    var parent = [document.documentElement, document.body]
      .filter(Boolean)
      .pop();
    var s = document.createElement("script");
    parent.appendChild(s);
    s.dataset.zone = ZONE;
    s.src = SRC;
    window.__monetagInjected = true;
  }

  function arm() {
    if (shouldArm()) inject();
  }

  arm();
  // SPA navigation (#/get → #/v, #/ → #/get, ...) never reloads the page,
  // so re-check on every hash change as well.
  window.addEventListener("hashchange", arm);
})();`;
}
