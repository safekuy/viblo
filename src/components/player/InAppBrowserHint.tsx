"use client";

// =====================================================================
// IN-APP BROWSER HINT (mobile popup fix, part 2)
// =====================================================================
// Even with the tag loaded early, popups/popunders are hard-blocked by
// in-app browsers (Telegram, WhatsApp, Facebook, Instagram, TikTok,
// Android WebView...). This site is distributed through Telegram links,
// so a large share of mobile visitors never see the popup simply because
// of WHERE they opened it — not because of the code.
//
// This component:
//   1. Detects in-app / webview browsers on mobile only.
//   2. Shows a small dismissible banner explaining that popups are
//      blocked there, with a one-tap "Buka di Chrome" button on Android
//      (chrome intent:// URL with an https fallback) and a copy-link +
//      hint on iOS (iOS webviews cannot switch to Safari directly).
//   3. Dismissal is stored per tab (sessionStorage).
//
// Used on GetPage (#/get) and VideoPlayerPage (#/v).
// =====================================================================

import { useState } from "react";

const DISMISS_KEY = "xtubs_iab_hint_dismissed";

export type InAppDetection = {
  inApp: boolean;
  name: string;
  isMobile: boolean;
  isAndroid: boolean;
  isIOS: boolean;
};

/** Detect common in-app / embedded browsers via user-agent. */
export function detectInAppBrowser(ua: string): InAppDetection {
  const result: InAppDetection = {
    inApp: false,
    name: "",
    isMobile: false,
    isAndroid: false,
    isIOS: false,
  };

  if (!ua) return result;

  result.isAndroid = /Android/i.test(ua);
  result.isIOS = /iPhone|iPad|iPod/i.test(ua);
  result.isMobile = /Mobi|Android|iPhone|iPad|iPod/i.test(ua);

  // Ordered list: (pattern, display name) — first match wins.
  const apps: [RegExp, string][] = [
    [/Telegram|TGWeb|tgWebApp/i, "Telegram"],
    [/FBAN|FBAV|FB_IAB|Instagram|FBSV/i, "Facebook/Instagram"],
    [/musical_ly|bytedance|TikTok|snssdk/i, "TikTok"],
    [/WhatsApp/i, "WhatsApp"],
    [/MicroMessenger/i, "WeChat"],
    [/Line\/\d/i, "LINE"],
    [/Viber/i, "Viber"],
    [/Snapchat/i, "Snapchat"],
    [/Twitter/i, "X (Twitter)"],
    // Generic Android embedded WebView
    [/;\s*wv\)/i, "Browser bawaan aplikasi"],
  ];

  for (const [re, name] of apps) {
    if (re.test(ua)) {
      result.inApp = true;
      result.name = name;
      break;
    }
  }

  return result;
}

/** Android intent URL that opens the current page in Chrome. */
export function buildChromeIntentUrl(url: string): string {
  const withoutScheme = url.replace(/^https?:\/\//i, "");
  const fallback = encodeURIComponent(url);
  return (
    `intent://${withoutScheme}#Intent;scheme=https;package=com.android.chrome;` +
    `S.browser_fallback_url=${fallback};end`
  );
}

// ---------------------------------------------------------------------
// Hint state — read ONCE via lazy useState initializer (client-only:
// the whole App mounts with ssr:false, so window/navigator exist).
// null = do not show (dismissed before, not an in-app browser, or not
// mobile). Using a lazy initializer avoids setState-in-effect cascades.
// ---------------------------------------------------------------------
type HintState = {
  appName: string;
  pageUrl: string;
  isAndroid: boolean;
  isIOS: boolean;
};

function readHintState(): HintState | null {
  try {
    if (typeof window === "undefined" || typeof navigator === "undefined") {
      return null;
    }
    if (window.sessionStorage.getItem(DISMISS_KEY) === "1") return null;
    const det = detectInAppBrowser(navigator.userAgent || "");
    if (!det.inApp || !det.isMobile) return null;
    return {
      appName: det.name,
      pageUrl: window.location.href,
      isAndroid: det.isAndroid,
      isIOS: det.isIOS,
    };
  } catch {
    /* storage/UA unavailable — do not show */
    return null;
  }
}

export default function InAppBrowserHint() {
  const [state, setState] = useState<HintState | null>(readHintState);
  const [copied, setCopied] = useState(false);

  const dismiss = () => {
    try {
      window.sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {}
    setState(null);
  };
  const openInChrome = () => {
    if (!state) return;
    try {
      window.location.href = buildChromeIntentUrl(state.pageUrl);
    } catch {
      window.open(state.pageUrl, "_blank", "noopener,noreferrer");
    }
  };

  const copyLink = async () => {
    if (!state) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(state.pageUrl);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } catch {}
  };

  if (!state) return null;

  return (
    <div
      className="fixed top-0 left-0 right-0 z-50 px-3 pb-3 pt-2"
      data-no-direct-fallback="true"
      style={{
        paddingTop: "max(env(safe-area-inset-top), 8px)",
        background: "rgba(6, 8, 16, 0.96)",
        borderBottom: "1px solid rgba(148, 163, 184, 0.25)",
        backdropFilter: "blur(8px)",
      }}
      role="alert"
    >
      <div className="mx-auto max-w-md flex items-start gap-2.5">
        <svg
          viewBox="0 0 24 24"
          className="w-5 h-5 mt-0.5 flex-shrink-0"
          fill="none"
          stroke="#fbbf24"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
          <line x1="12" y1="9" x2="12" y2="13" />
          <line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>

        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold text-white leading-snug">
            Popup iklan diblokir oleh {state.appName}
          </p>
          <p className="text-[11px] text-slate-300 leading-snug mt-0.5">
            {state.isAndroid
              ? "Buka di Chrome agar popup iklan & video berfungsi normal."
              : state.isIOS
                ? "Buka di Safari: tekan ikon Share lalu pilih Open in Safari."
                : "Buka link ini di browser biasa agar popup iklan & video berfungsi normal."}
          </p>

          <div className="flex items-center gap-2 mt-2">
            {state.isAndroid && (
              <button
                onClick={openInChrome}
                className="px-3 py-1.5 rounded-full bg-white text-black text-xs font-semibold active:scale-[0.97] transition"
              >
                Buka di Chrome
              </button>
            )}
            {state.isIOS && (
              <button
                onClick={copyLink}
                className="px-3 py-1.5 rounded-full bg-white text-black text-xs font-semibold active:scale-[0.97] transition"
              >
                {copied ? "Tersalin" : "Salin Link"}
              </button>
            )}
            <button
              onClick={dismiss}
              className="px-2.5 py-1.5 rounded-full bg-white/10 text-slate-300 text-xs font-medium active:scale-[0.97] transition"
            >
              Tutup
            </button>
          </div>
        </div>

        <button
          onClick={dismiss}
          aria-label="Tutup"
          className="p-1 -m-1 text-slate-400 hover:text-white transition flex-shrink-0"
        >
          <svg
            viewBox="0 0 24 24"
            className="w-4 h-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>
    </div>
  );
}
