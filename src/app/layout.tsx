import type { Metadata, Viewport } from "next";
import { monetagBootstrapScript } from "@/lib/player/monetag";
import {
  adPopundersBootstrapScript,
  adPopunderPreconnectOrigins,
  exoclickDelegateChContent,
} from "@/lib/player/ads";
import "./globals.css";

export const metadata: Metadata = {
  title: "XTUBS Player — Video Streaming HD",
  description:
    "Full-screen video player with anti bom-click, anti bot, anti adblock, auto-pause with continue banner. Generator outputs player URL and 4-button landing page with auto-rotate.",
  keywords: [
    "xtubs",
    "video player",
    "anti bot",
    "anti adblock",
    "anti bom click",
    "auto pause",
    "video generator",
  ],
  authors: [{ name: "XTUBS" }],
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  themeColor: "#0b0f1a",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Delegate-CH ExoClick — dibangun dari PLAYER_CONFIG (null = popunder
  // ExoClick OFF → meta tidak dirender).
  const exoDelegateCh = exoclickDelegateChContent();
  return (
    <html lang="id" className="dark" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://cdn.videy.co" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://cdn2.videy.co" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://cdn.aceimg.com" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://video.twimg.com" crossOrigin="anonymous" />
        {/* Monetag popunder (mobile fix): warm up the connection to the tag
            domain as early as possible — on mobile networks this alone saves
            hundreds of ms of DNS+TLS for tag.min.js. */}
        <link rel="preconnect" href="https://al5sm.com" />
        <link rel="dns-prefetch" href="https://al5sm.com" />
        {/* ExoClick & Adsterra popunder — preconnect ke domain tag yang ON
            (daftar domain dibuat dari PLAYER_CONFIG.ads). */}
        {adPopunderPreconnectOrigins().map((origin) => (
          <link key={`ads-pc-${origin}`} rel="preconnect" href={origin} />
        ))}
        {/* Delegate-CH — PERSYARATAN RESMI ExoClick untuk popunder:
            mendelegasikan User-Agent Client Hints (Sec-CH-UA dst.) ke
            server sindikasi (s.pemsrv.com). Tanpa meta ini popunder
            ExoClick sering tidak serve. Host mengikuti PLAYER_CONFIG
            (ads.exoclick.popunder.adConfig.syndication_host). */}
        {exoDelegateCh && <meta httpEquiv="Delegate-CH" content={exoDelegateCh} />}
        {/* Early Monetag bootstrap — runs at HTML parse time, BEFORE any
            React/hydration code, so the tag is already loaded and its click
            listeners bound before the user's first tap. Without this, the
            popup misses the first click on mobile and (because of Monetag's
            1/24h frequency cap) never shows for that visitor.
            Injects only on routes in PLAYER_CONFIG.monetag.armRoutes.
            Runs at BUILD time (static export) → ends up in the static HTML. */}
        <script dangerouslySetInnerHTML={{ __html: monetagBootstrapScript() }} />
        {/* Early ExoClick & Adsterra popunder bootstrap — pola IDENTIK dengan
            Monetag di atas: berjalan saat HTML di-parse, SEBELUM React, dan
            meng-inject script popunder hanya bila hash route saat ini ada di
            PLAYER_CONFIG.ads.armRoutes (cek ulang tiap hashchange untuk alur
            SPA #/get → #/v). ON/OFF: PLAYER_CONFIG.ads.*.popunder.enabled. */}
        <script dangerouslySetInnerHTML={{ __html: adPopundersBootstrapScript() }} />
      </head>
      <body
        className="bg-[#0b0f1a] text-slate-200 antialiased"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
