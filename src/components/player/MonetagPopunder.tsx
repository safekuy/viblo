"use client";

// =====================================================================
// MONETAG POPUNDER TAG (zone from PLAYER_CONFIG.monetag) — FALLBACK
//
// ARCHITECTURE (mobile fix — read this before changing):
//
//   PRIMARY injector: the inline bootstrap script baked into the static
//   HTML at build time (src/lib/player/monetag.ts → layout.tsx <head>).
//   It runs at HTML parse time and injects the tag BEFORE the user's
//   first tap. This is what makes the popup actually fire on mobile:
//   the old effect-based injection ran only after React mounted the
//   #/v route and tag.min.js finished downloading, so on mobile the
//   first (most valuable) click was always missed — and Monetag's
//   1/24h frequency cap then swallowed the impression entirely.
//
//   THIS HOOK = defense-in-depth runtime fallback (e.g. if inline
//   scripts were stripped). It no-ops when the bootstrap already ran,
//   because it checks the DOM for script[data-zone=...] first.
//
// PLAYER-ONLY: this hook is still called exclusively from
// VideoPlayerPage (route #/v) — never on home / article / gen pages.
// The get page (#/get) is covered by the bootstrap itself (see
// PLAYER_CONFIG.monetag.armRoutes).
// =====================================================================

import { useEffect } from "react";
import { PLAYER_CONFIG } from "@/lib/player/config";

// Module-level guard: the tag must be appended only ONCE per full page load,
// even if the player component remounts for another video (key={route.id}).
let popunderInjected = false;

export function useMonetagPopunder() {
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;

    const m = PLAYER_CONFIG.monetag;
    if (!m.enabled) return;
    if (popunderInjected) return;

    // Safety: skip if the Monetag tag already exists in the DOM (i.e. the
    // early bootstrap in layout.tsx already injected it — the usual case).
    if (document.querySelector(`script[data-zone="${m.zone}"]`)) {
      popunderInjected = true;
      return;
    }

    // Fallback injection — same DOM result as the official Monetag snippet:
    // <script data-zone="..." src="https://.../tag.min.js"></script> on <body>.
    const s = document.createElement("script");
    s.dataset.zone = m.zone;
    s.src = m.src;
    (document.body || document.documentElement).appendChild(s);

    popunderInjected = true;
  }, []);
}
