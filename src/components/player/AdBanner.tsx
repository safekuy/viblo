"use client";

// =====================================================================
// AD BANNER MELAYANG — PENGGANTI TOMBOL TELEGRAM (halaman player #/v)
// =====================================================================
// Sumber banner & ON/OFF ada di SATU pengaturan: PLAYER_CONFIG.ads
// (src/lib/player/config.ts):
//
//   ads.floatingBanner.enabled → ON/OFF banner ini
//   ads.floatingBanner.network → "adsterra" | "exoclick" | "auto"
//     ("auto" = pakai yang ON; prioritas adsterra → exoclick)
//   ads.exoclick.banner.enabled  / ads.adsterra.banner.enabled
//     → ON/OFF per jaringan
//
// Teknis render:
//   - Banner Adsterra dirender di dalam iframe terisolasi. Script resmi
//     Adsterra memakai document.write — kalau dijalankan langsung di
//     halaman utama SETELAH halaman selesai dimuat, document.write akan
//     menimpa seluruh halaman. Di dalam iframe kosong, aman dan hasil
//     banner tampil normal.
//   - Banner ExoClick memakai snippet resmi: ad-provider.js +
//     <ins class="eas6a97888e10" data-zoneid="..."> + pola async
//     AdProvider.push({serve:{}}).
// =====================================================================

import { useEffect, useRef, useState } from "react";
import { AdsConfig, getConfig } from "@/lib/player/config";

type ResolvedBanner =
  | { network: "adsterra"; cfg: AdsConfig["adsterra"]["banner"] }
  | { network: "exoclick"; cfg: AdsConfig["exoclick"]["banner"] }
  | null;

/** Pilih jaringan banner sesuai pengaturan (sekali saat mount). */
function resolveBanner(): ResolvedBanner {
  const ads = getConfig().ads;
  if (!ads.floatingBanner.enabled) return null;

  const ast = ads.adsterra.banner;
  const exo = ads.exoclick.banner;
  const astOk = ast.enabled && !!(ast.key && ast.src);
  const exoOk = exo.enabled && !!(exo.providerSrc && exo.zoneId);

  const pickAdsterra = (): ResolvedBanner =>
    astOk ? { network: "adsterra", cfg: ast } : null;
  const pickExoclick = (): ResolvedBanner =>
    exoOk ? { network: "exoclick", cfg: exo } : null;

  switch (ads.floatingBanner.network) {
    case "adsterra":
      // Pilihan manual — fallback ke jaringan lain yang tersedia.
      return pickAdsterra() ?? pickExoclick();
    case "exoclick":
      return pickExoclick() ?? pickAdsterra();
    default:
      // "auto" — pakai apa pun yang tersedia (adsterra dulu).
      return pickAdsterra() ?? pickExoclick();
  }
}

export default function AdBanner({
  variant = "floating",
}: {
  /**
   * "floating" = banner melayang di bawah layar (halaman player #/v) —
   *              perilaku bawaan, dipakai VideoPlayerPage (tidak berubah).
   * "inline"   = banner biasa di dalam alur konten — dipakai halaman Get
   *              (#/get) untuk disisipkan di sela-sela tombol Video Link.
   * Sumber banner & ON/OFF tetap SATU pengaturan yang sama:
   * PLAYER_CONFIG.ads (floatingBanner + ads.*.banner).
   */
  variant?: "floating" | "inline";
}) {
  // Resolve SEKALI — konfigurasi iklan tidak berubah saat runtime, dan
  // komponen induk (VideoPlayerPage) re-render sangat sering karena
  // progress bar video.
  const [banner] = useState<ResolvedBanner>(() => resolveBanner());
  if (!banner) return null;

  const ad =
    banner.network === "adsterra" ? (
      <AdsterraBanner cfg={banner.cfg} />
    ) : (
      <ExoclickBanner cfg={banner.cfg} />
    );

  // data-no-direct-fallback: klik di area iklan tidak boleh memicu
  // redirect DirectClickFallback (sama seperti tombol Telegram dulu).
  if (variant === "inline") {
    // Banner inline (halaman Get #/get) — ikut lebar kolom tombol, bukan
    // melayang. Pointer-events normal (bukan overlay fixed).
    return (
      <div
        data-no-direct-fallback="true"
        className="w-full flex justify-center"
      >
        <div className="pointer-events-auto">{ad}</div>
      </div>
    );
  }

  return (
    <div
      data-no-direct-fallback="true"
      className="fixed bottom-20 left-0 right-0 z-20 flex justify-center px-2 pointer-events-none"
    >
      <div className="pointer-events-auto">{ad}</div>
    </div>
  );
}

// ----- Banner Adsterra (iframe terisolasi) -----

function AdsterraBanner({ cfg }: { cfg: AdsConfig["adsterra"]["banner"] }) {
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;
    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) return;

    // Tulis snippet resmi Adsterra ke dalam iframe kosong — aman dari
    // document.write dan tidak bisa menimpa halaman utama.
    doc.open();
    doc.write(
      `<script type="text/javascript">atOptions = {'key':'${cfg.key}','format':'${cfg.format}','height':${cfg.height},'width':${cfg.width},'params':{}};</script>` +
        `<script data-cfasync="false" type="text/javascript" src="${cfg.src}"></script>`
    );
    doc.close();
  }, [cfg]);

  return (
    <iframe
      ref={iframeRef}
      title="Advertisement"
      width={cfg.width}
      height={cfg.height}
      scrolling="no"
      style={{ display: "block", border: 0, maxWidth: "100%" }}
    />
  );
}

// ----- Banner ExoClick (ad-provider.js + <ins>) -----

function ExoclickBanner({ cfg }: { cfg: AdsConfig["exoclick"]["banner"] }) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || host.firstChild) return;

    // 1) Muat ad-provider.js resmi — satu kali per halaman.
    if (!document.querySelector(`script[src="${cfg.providerSrc}"]`)) {
      const provider = document.createElement("script");
      provider.async = true;
      provider.type = "application/javascript";
      provider.src = cfg.providerSrc;
      (document.body || document.documentElement).appendChild(provider);
    }

    // 2) Slot iklan resmi ExoClick: <ins class="eas6a97888e10">.
    const ins = document.createElement("ins");
    ins.className = "eas6a97888e10";
    ins.setAttribute("data-zoneid", cfg.zoneId);
    ins.style.display = "block";
    host.appendChild(ins);

    // 3) Pola async resmi ExoClick: minta provider (re)scan slot.
    const w = window as unknown as { AdProvider?: Record<string, unknown>[] };
    try {
      w.AdProvider = w.AdProvider || [];
      w.AdProvider.push({ serve: {} });
    } catch {
      /* provider belum siap — diabaikan */
    }
  }, [cfg]);

  return <div ref={hostRef} className="flex justify-center" />;
}
