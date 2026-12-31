"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getConfig } from "@/lib/player/config";
import {
  BotCheckResult,
  detectAdblock,
  fmtTime,
  idToSource,
  makeClickGuard,
  runAntiBotChecks,
} from "@/lib/player/utils";
import { useHistatsTracker } from "@/components/player/HistatsTracker";
import { useMonetagPopunder } from "@/components/player/MonetagPopunder";
import InAppBrowserHint from "@/components/player/InAppBrowserHint";
import { useDirectClickFallback } from "@/components/player/DirectClickFallback";
import AdBanner from "@/components/player/AdBanner";

type PauseState = "idle" | "paused" | "redirecting";

// Resolve pause interval from URL query (allows ?pauseMs=5000 for quick testing)
function resolvePauseInterval(defaultMs: number): number {
  if (typeof window === "undefined") return defaultMs;
  const tryParse = (s: string | null) => {
    if (!s) return null;
    const n = parseInt(s, 10);
    return !isNaN(n) && n > 0 ? n : null;
  };
  const fromSearch = tryParse(new URLSearchParams(window.location.search).get("pauseMs"));
  if (fromSearch) return fromSearch;
  const hash = window.location.hash;
  const hIdx = hash.indexOf("?");
  if (hIdx >= 0) {
    const fromHash = tryParse(new URLSearchParams(hash.slice(hIdx + 1)).get("pauseMs"));
    if (fromHash) return fromHash;
  }
  return defaultMs;
}

// =====================================================================
// MULTI-SOURCE MP4 FALLBACK LADDER
// =====================================================================
// CDN mp4 punya aturan Referer yang SALING BERTENTANGAN:
//   - Sebagian MENOLAK Referer pihak ketiga (videy.co, twimg, dll.)
//     → hanya jalan TANPA Referer (referrerpolicy="no-referrer").
//   - Sebagian justru MEWAJIBKAN ada Referer (mis. qu.ax) — tanpa
//     Referer, request di-redirect 302 ke halaman HTML dan <video>
//     error (MEDIA_ERR_SRC_NOT_SUPPORTED).
// Solusi: coba bertahap. Percobaan pertama tetap TANPA referer
// (perilaku lama — CDN utama tetap aman), lalu kalau gagal dicoba
// lagi DENGAN referer, lalu dengan upgrade http→https (mixed content
// di halaman https). Satu error = naik satu anak tangga.
// =====================================================================

type LoadAttempt = {
  referrerPolicy: string;
  src: string;
};

/** Defensif: source tanpa protokol tapi bentuknya domain → https:// */
function normalizeSource(src: string): string {
  if (!src) return src;
  if (/^https?:\/\//i.test(src) || src.startsWith("//")) return src;
  if (/^[\w-]+\.[\w.-]+/.test(src)) return "https://" + src;
  return src;
}

/** Urutan percobaan memuat source (lihat blok komentar di atas). */
function buildLoadAttempts(src: string): LoadAttempt[] {
  const attempts: LoadAttempt[] = [
    // 1) Tanpa Referer — CDN yang memblokir referer pihak ketiga.
    { referrerPolicy: "no-referrer", src },
    // 2) Dengan Referer — CDN yang mewajibkan Referer (mis. qu.ax).
    { referrerPolicy: "strict-origin-when-cross-origin", src },
  ];
  try {
    const u = new URL(src);
    if (u.protocol === "http:") {
      // 3a) Halaman https memblokir video http (mixed content) —
      // upaya terakhir: naikkan ke https.
      u.protocol = "https:";
      attempts.push({
        referrerPolicy: "strict-origin-when-cross-origin",
        src: u.toString(),
      });
      return attempts;
    }
  } catch {
    /* bukan URL absolut — tidak ada yang bisa di-upgrade */
  }
  // 3b) Sudah https — percobaan terakhir: reload biasa (jaringan flaky).
  attempts.push({ referrerPolicy: "strict-origin-when-cross-origin", src });
  return attempts;
}

/**
 * Terapkan kebijakan referer level DOKUMEN (meta[name=referrer]).
 *
 * PENTING (diverifikasi empiris): Chrome MENGABAIKAN atribut
 * referrerpolicy pada elemen <video> — request media selalu mengikuti
 * kebijakan dokumen. Situs ini memasang <meta name="referrer"
 * content="no-referrer"> (lihat layout.tsx), jadi satu-satunya cara
 * mengirim Referer untuk video adalah mengubah meta ini secara
 * dinamis (qu.ax menerima referer apa pun — yang penting ada).
 */
function applyDocumentReferrerPolicy(policy: string) {
  if (typeof document === "undefined") return;
  const meta = document.querySelector('meta[name="referrer"]');
  if (meta) meta.setAttribute("content", policy);
}

export default function VideoPlayerPage({ id }: { id: string }) {
  const cfg = getConfig();
  const pauseIntervalMs = resolvePauseInterval(cfg.pauseIntervalMs);
  const maxPauses = cfg.maxPauses;

  const videoRef = useRef<HTMLVideoElement>(null);
  const pauseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const redirectingRef = useRef(false);
  const [clickGuard] = useState(() => makeClickGuard(cfg));
  // Pause counter as state so the remainingPauses badge re-renders correctly
  const [pauseCount, setPauseCount] = useState(0);

  const [source] = useState<string>(() => {
    return normalizeSource(id ? idToSource(id) : cfg.demoVideoUrl);
  });
  // Tangga percobaan untuk source ini — dibangun sekali per mount.
  const [loadAttempts] = useState<LoadAttempt[]>(() =>
    buildLoadAttempts(source)
  );
  // Indeks percobaan yang sedang aktif (naik lewat handleError).
  const attemptRef = useRef(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [botCheck, setBotCheck] = useState<BotCheckResult>(() => {
    if (typeof window === "undefined") return { blocked: false, reasons: [] };
    return runAntiBotChecks(cfg);
  });
  const [adblock, setAdblock] = useState(false);
  const [paused, setPaused] = useState<PauseState>("idle");
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [nextPauseIn, setNextPauseIn] = useState(pauseIntervalMs / 1000);
  const [showControls, setShowControls] = useState(true);
  const [fs, setFs] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);

  // Histats analytics — injects the Histats script once on the player page
  // (fires on all player screens: normal, bot-block, and adblock warning).
  useHistatsTracker();

  // Monetag popunder (zone 10918787) — injected once, ONLY on the player page.
  useMonetagPopunder();

  // In-app browser fallback (Facebook/X/TikTok webviews block popunders):
  // one same-tab smartlink redirect per session on the first playback tap.
  useDirectClickFallback();

  // Anti-adblock detection
  useEffect(() => {
    if (!cfg.antiAdblock.enabled) return;
    let cancelled = false;
    detectAdblock(200).then((blocked) => {
      if (!cancelled) setAdblock(blocked);
    });
    return () => {
      cancelled = true;
    };
  }, [cfg.antiAdblock.enabled]);

  // Reset pause timer — only if we haven't hit the max-pauses limit
  const resetPauseTimer = useCallback(() => {
    if (pauseTimerRef.current) clearTimeout(pauseTimerRef.current);
    if (pauseCount >= maxPauses) {
      setNextPauseIn(0);
      return;
    }
    setNextPauseIn(pauseIntervalMs / 1000);
    pauseTimerRef.current = setTimeout(() => {
      const v = videoRef.current;
      if (!v || redirectingRef.current) return;
      // Re-check latest count via functional setState pattern
      setPauseCount((cur) => {
        if (cur >= maxPauses) return cur;
        if (!v.paused) {
          v.pause();
          setPaused("paused");
          return cur + 1;
        }
        return cur;
      });
    }, pauseIntervalMs);
  }, [pauseIntervalMs, maxPauses, pauseCount]);

  // Live countdown of seconds until next pause
  useEffect(() => {
    if (paused !== "idle") return;
    if (pauseCount >= maxPauses) return;
    const interval = setInterval(() => {
      const v = videoRef.current;
      if (!v || !v.duration) return;
      const elapsedInCycle = v.currentTime % (pauseIntervalMs / 1000);
      const remain = pauseIntervalMs / 1000 - elapsedInCycle;
      setNextPauseIn(Math.max(0, Math.ceil(remain)));
    }, 500);
    return () => clearInterval(interval);
  }, [paused, pauseIntervalMs, maxPauses, pauseCount]);

  // Cleanup
  useEffect(() => {
    return () => {
      if (pauseTimerRef.current) clearTimeout(pauseTimerRef.current);
    };
  }, []);

  // Terapkan kebijakan referer percobaan AKTIF:
  // 1) meta dokumen (yang benar-benar dipakai Chrome untuk request video),
  // 2) atribut elemen (diabaikan Chrome utk <video>, tapi aman untuk
  //    browser lain yang menghormatinya).
  // Percobaan pertama = no-referrer (perilaku lama). Setelah retry,
  // kebijakan mengikuti anak tangga aktif (lihat handleError).
  useEffect(() => {
    const v = videoRef.current;
    const attempt = loadAttempts[attemptRef.current] ?? loadAttempts[0];
    if (attempt) {
      applyDocumentReferrerPolicy(attempt.referrerPolicy);
      if (v) {
        v.setAttribute("referrerpolicy", attempt.referrerPolicy);
        // Hint the browser to prioritize this media request — speeds up the
        // first buffer on mobile networks (supported by Chromium; harmless if
        // unsupported).
        v.setAttribute("fetchpriority", "high");
      }
    }
    // Also re-run after bot-check / adblock screens clear: the <video> only
    // mounts once those early-returns stop rendering, and `source` alone
    // would not re-trigger this effect in that flow.
  }, [source, botCheck.blocked, adblock, loadAttempts]);

  // Video event handlers
  const handleLoadedMetadata = () => {
    const v = videoRef.current;
    if (!v) return;
    // Ensure duration is a valid finite number
    const dur = v.duration;
    setDuration(isFinite(dur) && dur > 0 ? dur : 0);
    // Sync volume state from video element
    setVolume(v.volume);
    setMuted(v.muted);
    setLoading(false);
    setError(null);
  };

  const handleTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    setCurrentTime(v.currentTime);
  };

  const handleVolumeChange = () => {
    const v = videoRef.current;
    if (!v) return;
    setVolume(v.volume);
    setMuted(v.muted);
  };

  const handleVolumeSlider = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = videoRef.current;
    const vol = parseFloat(e.target.value);
    if (v) {
      v.volume = vol;
      v.muted = vol === 0;
    }
    setVolume(vol);
    setMuted(vol === 0);
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    if (!v.muted && v.volume === 0) {
      v.volume = 0.5;
      setVolume(0.5);
    }
    setMuted(v.muted);
  };

  const handlePlay = () => {
    setLoading(false);
    setIsPlaying(true);
    resetPauseTimer();
  };

  const handlePauseEvt = () => {
    setIsPlaying(false);
  };

  const handleError = () => {
    // MULTI-SOURCE FALLBACK: naik satu anak tangga per error.
    // [1] tanpa referer → [2] dengan referer → [3] dengan referer +
    // https (kalau sourcenya http). Semua gagal → tampilkan error.
    const v = videoRef.current;
    const next = attemptRef.current + 1;
    if (v && next < loadAttempts.length) {
      attemptRef.current = next;
      const attempt = loadAttempts[next];
      // PENTING: terapkan kebijakan referer SEBELUM mengganti src —
      // request baru harus sudah memakai kebijakan percobaan ini.
      // (Meta dokumen dulu — itu yang dipakai Chrome untuk video —
      // lalu atribut elemen untuk browser lain.)
      applyDocumentReferrerPolicy(attempt.referrerPolicy);
      v.setAttribute("referrerpolicy", attempt.referrerPolicy);
      v.setAttribute("fetchpriority", "high");
      if (v.src !== attempt.src) v.src = attempt.src;
      try {
        v.load();
        return;
      } catch {}
    }
    setLoading(false);
    setError(
      "This video source could not be loaded. The CDN may be blocking cross-origin requests (CORS / 403). Try a different CDN URL or host the video on your own domain."
    );
  };

  // Continue button: open Telegram in new tab, then resume
  const handleContinue = () => {
    if (!clickGuard()) return;
    try {
      window.open(cfg.continueUrl, "_blank", "noopener,noreferrer");
    } catch {}
    setPaused("redirecting");
    setTimeout(() => {
      const v = videoRef.current;
      if (v) v.play().catch(() => {});
      setPaused("idle");
      redirectingRef.current = false;
      resetPauseTimer();
    }, 700);
  };

  // Toggle play/pause on video click
  const togglePlayPause = () => {
    if (!clickGuard()) return;
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  };

  // Fullscreen
  const toggleFullscreen = () => {
    if (!clickGuard()) return;
    const el = document.documentElement;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().then(() => setFs(true)).catch(() => {});
    } else {
      document.exitFullscreen?.().then(() => setFs(false)).catch(() => {});
    }
  };

  useEffect(() => {
    const onFsChange = () => setFs(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // Auto-hide controls
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const onMove = () => {
      setShowControls(true);
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        const v = videoRef.current;
        if (v && !v.paused) setShowControls(false);
      }, 3000);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("touchstart", onMove);
    onMove();
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("touchstart", onMove);
      if (t) clearTimeout(t);
    };
  }, []);

  // ----- Render -----

  if (botCheck.blocked) {
    return (
      <BotBlockScreen
        reasons={botCheck.reasons}
        onContinue={() => setBotCheck({ blocked: false, reasons: [] })}
      />
    );
  }

  if (adblock) {
    return (
      <AdblockScreen
        title={cfg.antiAdblock.warningTitle}
        message={cfg.antiAdblock.warningMessage}
        onRetry={() => {
          setAdblock(false);
          detectAdblock(200).then(setAdblock);
        }}
      />
    );
  }

  const remainingPauses = Math.max(0, maxPauses - pauseCount);

  return (
    <div
      className="fixed inset-0 bg-black overflow-hidden select-none"
      style={{ touchAction: "manipulation" }}
    >
      {/* In-app browser warning — Telegram/WhatsApp/FB webviews block popup
          ads (and use strict video policies). Shows "Buka di Chrome" banner. */}
      <InAppBrowserHint />

      {/* Video element — fills the whole viewport.
          referrerpolicy diatur via ref effect (bukan atribut JSX yang
          valid utk <video> di React TS): percobaan pertama tanpa Referer
          (bypass blokir referer pihak ketiga), lalu bertahap dengan
          Referer — lihat MULTI-SOURCE FALLBACK LADDER di atas. */}
      <video
        ref={videoRef}
        src={source}
        className="absolute inset-0 w-full h-full object-contain bg-black"
        controls={false}
        playsInline
        webkit-playsinline="true"
        preload="auto"
        onLoadedMetadata={handleLoadedMetadata}
        onTimeUpdate={handleTimeUpdate}
        onVolumeChange={handleVolumeChange}
        onPlay={handlePlay}
        onPause={handlePauseEvt}
        onError={handleError}
        onCanPlay={() => {
          attemptRef.current = 0;
          setLoading(false);
        }}
        onContextMenu={(e) => e.preventDefault()}
        onClick={togglePlayPause}
      />

      {/* Loading spinner */}
      {loading && !error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black z-30 pointer-events-none">
          <div className="w-12 h-12 border-2 border-white/20 border-t-white rounded-full animate-spin" />
        </div>
      )}

      {/* Error overlay */}
      {error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/95 z-40 px-6 text-center">
          <div className="text-base font-medium text-white/90 mb-4 max-w-md">
            {error}
          </div>
          <button
            data-no-direct-fallback="true"
            onClick={() => location.reload()}
            className="px-5 py-2.5 rounded-full bg-white text-black text-sm font-semibold hover:bg-white/90 transition"
          >
            Retry
          </button>
        </div>
      )}

      {/* Center play button — shows whenever video is not playing:
          - Initial state (before first play)
          - Manually paused
          - After video ended
          Does NOT show during auto-pause (continue banner handles that). */}
      {paused === "idle" && !loading && !error && !isPlaying && (
        <button
          onClick={togglePlayPause}
          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 w-20 h-20 rounded-full bg-black/40 backdrop-blur-md border-2 border-white/50 flex items-center justify-center hover:bg-black/60 hover:scale-110 transition-all duration-200 group"
          aria-label="Play"
        >
          {/* Subtle pulse ring */}
          <span className="absolute inset-0 rounded-full border-2 border-white/30 animate-ping opacity-30" />
          <svg
            viewBox="0 0 24 24"
            className="w-9 h-9 ml-1 fill-white group-hover:fill-white transition-transform duration-200 group-hover:scale-110"
          >
            <path d="M8 5v14l11-7z" />
          </svg>
        </button>
      )}

      {/* Bottom controls (auto-hide) — minimal: progress + time + fullscreen only */}
      <div
        className={`absolute bottom-0 left-0 right-0 z-20 px-4 pb-3 pt-16 bg-gradient-to-t from-black/90 via-black/40 to-transparent transition-opacity duration-300 ${
          showControls ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
      >
        {/* Progress bar */}
        <div
          className="relative h-1 bg-white/25 rounded-full cursor-pointer group mb-2"
          onClick={(e) => {
            if (!clickGuard()) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = (e.clientX - rect.left) / rect.width;
            const v = videoRef.current;
            if (v) v.currentTime = ratio * duration;
          }}
        >
          <div
            className="absolute left-0 top-0 h-full bg-white rounded-full"
            style={{ width: `${duration > 0 ? (currentTime / duration) * 100 : 0}%` }}
          />
          <div
            className="absolute top-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-white shadow-md opacity-0 group-hover:opacity-100 transition-opacity"
            style={{
              left: `calc(${duration > 0 ? (currentTime / duration) * 100 : 0}% - 6px)`,
            }}
          />
        </div>

        {/* Time + volume + fullscreen */}
        <div className="flex items-center justify-between gap-3">
          {/* Left: time display */}
          <span className="text-xs text-white/90 font-mono tabular-nums select-none">
            {fmtTime(currentTime)} <span className="text-white/40">/</span> {fmtTime(duration)}
          </span>

          {/* Right: play/pause + volume + fullscreen */}
          <div className="flex items-center gap-2">
            {/* Play/pause button */}
            <button
              onClick={togglePlayPause}
              className="text-white/80 hover:text-white transition p-1"
              aria-label={isPlaying ? "Pause" : "Play"}
              title={isPlaying ? "Pause" : "Play"}
            >
              {isPlaying ? (
                <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current">
                  <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current">
                  <path d="M8 5v14l11-7z" />
                </svg>
              )}
            </button>

            {/* Volume control — mute button + slider on hover */}
            <div className="flex items-center gap-1 group/vol">
              <button
                onClick={toggleMute}
                className="text-white/80 hover:text-white transition p-1"
                aria-label={muted ? "Unmute" : "Mute"}
                title={muted ? "Unmute" : "Mute"}
              >
                {muted || volume === 0 ? (
                  <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current">
                    <path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z" />
                  </svg>
                ) : volume < 0.5 ? (
                  <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current">
                    <path d="M7 9v6h4l5 5V4l-5 5H7z M14 7.97v8.06c1.48-.73 2.5-2.25 2.5-4.03s-1.02-3.29-2.5-4.03z" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current">
                    <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z" />
                  </svg>
                )}
              </button>
              {/* Volume slider — expands on hover */}
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={muted ? 0 : volume}
                onChange={handleVolumeSlider}
                className="w-0 group-hover/vol:w-16 transition-all duration-200 accent-white h-1 cursor-pointer"
                aria-label="Volume"
              />
            </div>

            {/* Fullscreen button */}
            <button
              onClick={toggleFullscreen}
              className="text-white/80 hover:text-white transition p-1"
              aria-label="Fullscreen"
              title="Fullscreen"
            >
              {fs ? (
                <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current">
                  <path d="M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current">
                  <path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z" />
                </svg>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* CONTINUE BANNER (auto-pause overlay) — no close button,
          only "Continue Video" can dismiss it */}
      {paused === "paused" && (
        <ContinueBanner
          onContinue={handleContinue}
          continueUrl={cfg.continueUrl}
          currentTime={currentTime}
          duration={duration}
        />
      )}

      {/* Floating ad banner — PENGGANTI tombol Telegram (Adsterra /
          ExoClick, sesuai PLAYER_CONFIG.ads). Centered at bottom,
          positioned above the player controls (bottom-20). Hidden
          during auto-pause banner. */}
      {paused !== "paused" && <AdBanner />}

      {/* Redirecting toast */}
      {paused === "redirecting" && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-40 pointer-events-none">
          <div className="bg-white/10 backdrop-blur-md border border-white/20 px-5 py-3 rounded-full text-sm font-medium text-white shadow-2xl">
            Opening link in new tab…
          </div>
        </div>
      )}
    </div>
  );
}

// ----- Continue banner (modern, minimal) -----

function ContinueBanner({
  onContinue,
  continueUrl,
  currentTime,
  duration,
}: {
  onContinue: () => void;
  continueUrl: string;
  currentTime: number;
  duration: number;
}) {
  const remain = Math.max(0, Math.floor(duration - currentTime));
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/90 backdrop-blur-md px-4">
      <div className="max-w-sm w-full text-center">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-white text-black mb-5">
          <svg viewBox="0 0 24 24" className="w-8 h-8 ml-0.5 fill-black">
            <path d="M8 5v14l11-7z" />
          </svg>
        </div>
        <h2 className="text-2xl font-bold text-white mb-2 tracking-tight">
          Continue Watching
        </h2>
        <p className="text-sm text-white/60 mb-6">
          {remain > 0 ? (
            <>
              <span className="font-mono text-white/90">{fmtTime(remain)}</span> remaining
            </>
          ) : (
            "Tap continue to keep watching"
          )}
        </p>

        <button
          data-no-direct-fallback="true"
          onClick={onContinue}
          className="w-full px-5 py-3.5 rounded-full bg-white text-black font-semibold text-sm hover:bg-white/90 active:scale-[0.98] transition-all shadow-lg"
        >
          Continue Video
        </button>
      </div>
    </div>
  );
}

// ----- Bot block screen (minimal, no back button) -----

function BotBlockScreen({
  reasons,
  onContinue,
}: {
  reasons: string[];
  onContinue: () => void;
}) {
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-black text-white px-4">
      <div className="max-w-sm w-full bg-white/5 border border-white/15 rounded-3xl p-8 text-center">
        <div className="text-5xl mb-4">🛡️</div>
        <h2 className="text-xl font-bold mb-2">Verification Required</h2>
        <p className="text-sm text-white/60 mb-5">
          Automated activity detected. Tap continue to proceed.
        </p>
        <button
          data-no-direct-fallback="true"
          onClick={onContinue}
          className="w-full px-5 py-3 rounded-full bg-white text-black font-semibold text-sm hover:bg-white/90 transition"
        >
          Continue
        </button>
      </div>
    </div>
  );
}

// ----- Adblock screen (minimal, no back button) -----

function AdblockScreen({
  title,
  message,
  onRetry,
}: {
  title: string;
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-black text-white px-4">
      <div className="max-w-sm w-full bg-white/5 border border-amber-500/30 rounded-3xl p-8 text-center">
        <div className="text-5xl mb-4">⚠️</div>
        <h2 className="text-xl font-bold text-amber-300 mb-2">{title}</h2>
        <p className="text-sm text-white/60 mb-5">{message}</p>
        <button
          data-no-direct-fallback="true"
          onClick={onRetry}
          className="w-full px-5 py-3 rounded-full bg-white text-black font-semibold text-sm hover:bg-white/90 transition"
        >
          Check Again
        </button>
      </div>
    </div>
  );
}
