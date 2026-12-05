"use client";

// =====================================================================
// DIRECT CLICK FALLBACK (in-app browsers: Facebook, X, TikTok, ...)
// =====================================================================
// Why this exists: in-app browsers block window.open() AND background
// tabs system-wide, so the Monetag popunder can never visibly fire there
// (the tag loads fine, but the popup/redirect it triggers is swallowed).
// No code can force a new tab inside those webviews.
//
// The industry-standard popunder-equivalent for in-app traffic is a
// SAME-TAB redirect on a real user click (a navigation gesture is always
// allowed, even in the strictest webviews).
//
// Behavior:
//   - Armed ONLY inside mobile in-app browsers (normal mobile browsers
//     and desktop get the real Monetag popunder instead).
//   - Fires at most ONCE per session (sessionStorage flag), on the first
//     genuine playback interaction (video tap, play button, controls...).
//   - Clicks inside any [data-no-direct-fallback] element are ignored —
//     mark utility UI with that attribute (Retry, Continue Video,
//     Telegram button, hint banner, bot/adblock screens).
//   - Target is picked randomly from PLAYER_CONFIG.directClickFallback.urls.
//
// Fully additive: a document-level capture listener, no existing handler
// or layout is modified.
// =====================================================================

import { useEffect } from "react";
import { getConfig } from "@/lib/player/config";
import { detectInAppBrowser } from "@/components/player/InAppBrowserHint";

const FIRED_KEY = "xtubs_dcf_fired";

export function useDirectClickFallback() {
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;

    const cfg = getConfig();
    const dcf = cfg.directClickFallback;
    if (!dcf.enabled || dcf.urls.length === 0) return;

    // Arm only for mobile in-app browsers — everywhere else the Monetag
    // popunder already works (early bootstrap fix) and would double-serve.
    let arm = false;
    try {
      const det = detectInAppBrowser(navigator.userAgent || "");
      arm = det.inApp && det.isMobile;
    } catch {
      arm = false;
    }
    if (!arm) return;

    const onClick = (e: MouseEvent) => {
      try {
        // Once per session
        if (window.sessionStorage.getItem(FIRED_KEY) === "1") return;
        // Never on utility buttons / banners
        const target = e.target as Element | null;
        if (target && target.closest("[data-no-direct-fallback]")) return;

        window.sessionStorage.setItem(FIRED_KEY, "1");
        const url = dcf.urls[Math.floor(Math.random() * dcf.urls.length)];
        // Same-tab navigation = popunder equivalent inside webviews
        window.location.assign(url);
      } catch {
        /* storage unavailable — stay silent */
      }
    };

    // Capture phase: fires even if React handlers stopPropagation.
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
}
