"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import fluidPlayer, {
  FluidPlayerInstance,
} from "fluid-player";
import "fluid-player/src/css/fluidplayer.css";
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
// Tangga ini tetap berlaku di Fluid Player: elemen <video> tetap milik
// kita (dibuat manual, bukan lewat JSX) sehingga src/referrerpolicy
// bisa diganti langsung saat error.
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

/**
 * Atribut type untuk child <source> video.
 *
 * Fluid Player membaca URL konten dari child <source> (getCurrentSrc)
 * — atribut src milik elemen video tidak dibaca — dan WAJIB ada atribut
 * type (getCurrentSrcType memanggil .toLowerCase() pada type; tanpa type
 * script-nya crash). Type mengikuti ekstensi URL; default video/mp4.
 */
function sourceTypeFor(url: string): string {
  const u = (url || "").split("?")[0].toLowerCase();
  if (u.endsWith(".m3u8")) return "application/x-mpegURL";
  if (u.endsWith(".mpd")) return "application/dash+xml";
  if (u.endsWith(".webm")) return "video/webm";
  if (u.endsWith(".ogv") || u.endsWith(".ogg")) return "video/ogg";
  return "video/mp4";
}

export default function VideoPlayerPage({ id }: { id: string }) {
  const cfg = getConfig();
  const pauseIntervalMs = resolvePauseInterval(cfg.pauseIntervalMs);
  const maxPauses = cfg.maxPauses;

  // Host div (milik React) — elemen <video> Fluid Player dibuat manual
  // DI DALAMNYA lewat effect, bukan lewat JSX. Ini pola yang aman untuk
  // React: Fluid Player memindahkan/membungkus elemen video ke wrapper
  // sendiri (fluid_video_wrapper), sesuatu yang tidak boleh terjadi pada
  // node yang dikelola React (akan menyebabkan error reconciler saat
  // unmount). destroy() dipanggil saat cleanup.
  const hostRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playerRef = useRef<FluidPlayerInstance | null>(null);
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
  // Indeks percobaan yang sedang aktif (naik lewat onError di bawah).
  const attemptRef = useRef(0);
  // Durasi konten (bukan iklan) yang sudah diputar sejak pause terakhir —
  // dasar auto-pause. Memakai akumulator (bukan setTimeout wall-clock)
  // supaya durasi iklan VAST TIDAK ikut terhitung.
  const playedMsRef = useRef(0);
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

  // URL absolut semua anak tangga — dipakai mendeteksi apakah yang sedang
  // diputar adalah KONTEN kita (src cocok) atau KREATIF IKLAN VAST
  // (Fluid Player mengganti src video ke URL file iklan selama ad).
  const ourSrcUrls = useMemo(
    () =>
      loadAttempts.map((a) => {
        try {
          return new URL(a.src, window.location.href).href;
        } catch {
          return a.src;
        }
      }),
    [loadAttempts]
  );

  /** True saat iklan VAST sedang diputar (src video = file iklan). */
  const isAdActive = useCallback(() => {
    const v = videoRef.current;
    if (!v || !v.src) return false;
    return !ourSrcUrls.includes(v.src);
  }, [ourSrcUrls]);

  // =====================================================================
  // INISIALISASI FLUID PLAYER (+ VAST pre-roll ExoClick)
  // =====================================================================
  // Elemen <video> dibuat manual di dalam host div, lalu Fluid Player
  // dipasang padanya. Kontrol player (play/pause, progress bar, volume,
  // fullscreen, auto-hide) sekarang sepenuhnya milik Fluid Player.
  // VAST: tag dari PLAYER_CONFIG.ads.exoclick.vast dipasang sebagai
  // pre-roll. Auto-pause & tangga fallback tetap jalan di elemen video
  // yang sama. destroy() saat cleanup supaya navigasi SPA bersih.
  useEffect(() => {
    if (botCheck.blocked || adblock) return;
    const host = hostRef.current;
    if (!host) return;

    const attempt = loadAttempts[attemptRef.current] ?? loadAttempts[0];
    if (!attempt) return;

    // 1) Elemen video milik kita (bukan JSX — lihat komentar hostRef).
    const video = document.createElement("video");
    video.id = "xtubs-fluid-player";
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "true");
    video.preload = "auto";
    video.setAttribute("referrerpolicy", attempt.referrerPolicy);
    video.setAttribute("fetchpriority", "high");
    // Persis perilaku player lama: isi layar + letterbox (object-contain).
    video.style.width = "100%";
    video.style.height = "100%";
    video.style.objectFit = "contain";
    video.style.background = "#000";
    video.style.display = "block";
    // Kebijakan referer level dokumen (Chrome mengabaikan atribut elemen).
    applyDocumentReferrerPolicy(attempt.referrerPolicy);
    // Child <source> — dibaca Fluid Player sebagai originalSrc (dipakai
    // me-restore konten setelah iklan VAST selesai). Atribut src pada
    // elemen video tetap dipasang juga (itulah yang benar-benar dimuat
    // browser — atribut src menang atas child <source>), dan keduanya
    // disinkronkan oleh tangga fallback di onError.
    const sourceEl = document.createElement("source");
    sourceEl.setAttribute("src", attempt.src);
    sourceEl.setAttribute("type", sourceTypeFor(attempt.src));
    video.appendChild(sourceEl);
    video.src = attempt.src;
    host.appendChild(video);
    videoRef.current = video;

    // 2) Event handlers — setara dengan player lama.
    const onLoadedMetadata = () => {
      const dur = video.duration;
      setDuration(isFinite(dur) && dur > 0 ? dur : 0);
      setLoading(false);
      setError(null);
    };
    const onTimeUpdate = () => setCurrentTime(video.currentTime);
    const onPlay = () => {
      // 'play' juga menyala saat iklan mulai — reset akumulator saja,
      // durasi iklan tetap tidak dihitung (gate isAdActive di bawah).
      setLoading(false);
      playedMsRef.current = 0;
    };
    const onCanPlay = () => {
      attemptRef.current = 0;
      setLoading(false);
    };
    // MULTI-SOURCE FALLBACK: naik satu anak tangga per error.
    // [1] tanpa referer → [2] dengan referer → [3] referer + https.
    // Semua gagal → tampilkan error.
    const onError = () => {
      if (isAdActive()) {
        // KREATIF IKLAN RUSAK / gagal decode (MEDIA_ERR_DECODE). Fluid
        // Player hanya memulihkan diri untuk NETWORK_NO_SOURCE; decode
        // error membuat pre-roll menggantung (currentTime mentok 0,
        // tombol skip tak pernah aktif). Pulihkan dengan event 'ended'
        // sintetis — mekanisme PERSIS pressSkipButton internal Fluid
        // Player (switchToMainVideo): hapus UI iklan, restore konten,
        // autoplay. Tanpa ini pengguna terjebak di layar hitam.
        try {
          const ended = document.createEvent("Event");
          ended.initEvent("ended", false, true);
          video.dispatchEvent(ended);
        } catch {
          /* best-effort */
        }
        return;
      }
      const next = attemptRef.current + 1;
      if (next < loadAttempts.length) {
        attemptRef.current = next;
        const att = loadAttempts[next];
        // PENTING: terapkan kebijakan referer SEBELUM mengganti src —
        // request baru harus sudah memakai kebijakan percobaan ini.
        applyDocumentReferrerPolicy(att.referrerPolicy);
        video.setAttribute("referrerpolicy", att.referrerPolicy);
        video.setAttribute("fetchpriority", "high");
        if (video.src !== att.src) {
          video.src = att.src;
          // Sinkronkan child <source> supaya originalSrc Fluid Player
          // (basis restore setelah iklan) tetap cocok dengan percobaan aktif.
          sourceEl.setAttribute("src", att.src);
          sourceEl.setAttribute("type", sourceTypeFor(att.src));
        }
        try {
          video.load();
          return;
        } catch {}
      }
      setLoading(false);
      setError(
        "This video source could not be loaded. The CDN may be blocking cross-origin requests (CORS / 403). Try a different CDN URL or host the video on your own domain."
      );
    };

    video.addEventListener("loadedmetadata", onLoadedMetadata);
    video.addEventListener("timeupdate", onTimeUpdate);
    video.addEventListener("play", onPlay);
    video.addEventListener("canplay", onCanPlay);
    video.addEventListener("error", onError);

    // 3) Pasang Fluid Player + iklan VAST (tag dari PLAYER_CONFIG).
    const vast = cfg.ads.exoclick.vast;
    let player: FluidPlayerInstance | null = null;
    try {
      player = fluidPlayer(video, {
        layoutControls: {
          autoPlay: false,
          // Wrapper Fluid Player mengisi 100% host div (layar penuh).
          fillToContainer: true,
          doubleclickFullscreen: true,
          keyboardControl: true,
        },
        vastOptions:
          vast.enabled && vast.tag
            ? {
                adList: [{ roll: "preRoll", vastTag: vast.tag }],
                adText: "Advertisement",
                adClickable: true,
                vastTimeout: 8000,
                showProgressbarMarkers: true,
              }
            : { adList: [] },
      });
      playerRef.current = player;
    } catch {
      // Fluid Player gagal init (mis. browser sangat lama) — video tetap
      // bisa diputar langsung tanpa kontrol custom.
      playerRef.current = null;
    }

    return () => {
      video.removeEventListener("loadedmetadata", onLoadedMetadata);
      video.removeEventListener("timeupdate", onTimeUpdate);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("canplay", onCanPlay);
      video.removeEventListener("error", onError);
      try {
        player?.destroy();
      } catch {
        /* destroy best-effort */
      }
      host.textContent = "";
      videoRef.current = null;
      playerRef.current = null;
    };
    // cfg stabil (objek per-render), source/tangga per-mount; screens
    // (bot/adblock) memicu init ulang saat halaman utamanya baru muncul.
  }, [source, loadAttempts, botCheck.blocked, adblock, isAdActive]);

  // =====================================================================
  // AUTO-PAUSE (continue banner) — pengganti setTimeout wall-clock lama.
  // Akumulator 250ms: hanya menambah saat KONTEN (bukan iklan VAST)
  // benar-benar diputar. pauseIntervalMs konten tercapai → pause +
  // ContinueBanner. Maks. maxPauses kali (default 2).
  // =====================================================================
  useEffect(() => {
    if (botCheck.blocked || adblock) return;
    const TICK = 250;
    const interval = setInterval(() => {
      const v = videoRef.current;
      if (!v || redirectingRef.current || paused !== "idle") return;
      if (pauseCount >= maxPauses) return;
      if (v.paused || v.error) return;
      // Waktu iklan VAST tidak dihitung sebagai durasi tayang konten.
      if (isAdActive()) return;
      playedMsRef.current += TICK;
      if (playedMsRef.current >= pauseIntervalMs) {
        playedMsRef.current = 0;
        setPauseCount((c) => c + 1);
        setPaused("paused");
        try {
          v.pause();
        } catch {}
      }
    }, TICK);
    return () => clearInterval(interval);
  }, [botCheck.blocked, adblock, paused, pauseCount, maxPauses, pauseIntervalMs, isAdActive]);

  // Continue button: open smartlink in new tab, then resume
  const handleContinue = () => {
    if (!clickGuard()) return;
    try {
      window.open(cfg.continueUrl, "_blank", "noopener,noreferrer");
    } catch {}
    setPaused("redirecting");
    redirectingRef.current = true;
    setTimeout(() => {
      const v = videoRef.current;
      playedMsRef.current = 0;
      if (v) {
        try {
          if (playerRef.current) playerRef.current.play();
          else v.play().catch(() => {});
        } catch {}
      }
      setPaused("idle");
      redirectingRef.current = false;
    }, 700);
  };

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

  return (
    <div
      className="fixed inset-0 bg-black overflow-hidden select-none"
      style={{ touchAction: "manipulation" }}
    >
      {/* In-app browser warning — Telegram/WhatsApp/FB webviews block popup
          ads (and use strict video policies). Shows "Buka di Chrome" banner. */}
      <InAppBrowserHint />

      {/* FLUID PLAYER — pengganti kontrol custom lama (play/pause,
          progress bar, volume, fullscreen, auto-hide, tombol play besar).
          Elemen <video> dibuat manual di dalam host ini oleh effect di
          atas; Fluid Player memasang kontrol + iklan VAST pre-roll
          (PLAYER_CONFIG.ads.exoclick.vast) di sana. */}
      <div ref={hostRef} className="xtubs-player-host absolute inset-0 bg-black" />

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
        <h2 className="text-xl font-bold mb-2 text-amber-300">{title}</h2>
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
