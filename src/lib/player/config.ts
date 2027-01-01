// =====================================================================
// ---- IKLAN: EXOCLICK & ADSTERRA ----
// SATU pengaturan untuk semua iklan: banner, popunder, dan smartlink.
// Cara pakai: ganti "enabled" jadi true (ON) / false (OFF).
//
//  - banner       → banner melayang pengganti tombol Telegram (halaman
//                   player #/v), dirender oleh src/components/player/AdBanner.tsx
//  - popunder     → di-inject otomatis di halaman armRoutes (pola sama
//                   seperti Monetag), lihat src/lib/player/ads.ts
//  - smartlink    → dipakai di tombol "Video Link" halaman Get (#/get);
//                   slot 1 = ExoClick, slot 2 = Adsterra. Kalau OFF,
//                   tombol kembali memakai smartlink1/smartlink2 lama.
//  - vast         → iklan video pre-roll di player #/v, diputar oleh
//                   Fluid Player (exoclick.vast.tag = URL tag VAST)
// =====================================================================
export type AdsConfig = {
  /** Halaman (hash route) tempat popunder ExoClick/Adsterra aktif. */
  armRoutes: string[];

  /** Banner melayang pengganti tombol Telegram di halaman player (#/v). */
  floatingBanner: {
    enabled: boolean;
    /**
     * "auto"     → pakai banner yang ON (prioritas adsterra → exoclick)
     * "adsterra" → pakai banner Adsterra (fallback ke ExoClick kalau OFF)
     * "exoclick" → pakai banner ExoClick (fallback ke Adsterra kalau OFF)
     */
    network: "adsterra" | "exoclick" | "auto";
  };

  exoclick: {
    banner: {
      enabled: boolean;
      /** URL ad-provider.js resmi ExoClick. */
      providerSrc: string;
      /** ID zona banner ExoClick (data-zoneid). */
      zoneId: string;
    };
    popunder: {
      enabled: boolean;
      /** Persis objek adConfig resmi script popunder ExoClick. */
      adConfig: {
        ads_host: string;
        syndication_host: string;
        idzone: number;
        popup_fallback: boolean;
        popup_force: boolean;
        chrome_enabled: boolean;
        new_tab: boolean;
        frequency_period: number;
        frequency_count: number;
        trigger_method: number;
        trigger_class: string;
        trigger_delay: number;
        capping_enabled: boolean;
        tcf_enabled: boolean;
        agego_cross_site_enabled: boolean;
        only_inline: boolean;
      };
    };
    smartlink: {
      enabled: boolean;
      url: string;
    };
    /** Iklan VAST (video pre-roll) di halaman player #/v — Fluid Player. */
    vast: {
      enabled: boolean;
      /** URL tag VAST resmi ExoClick (vast.php?idz=...). */
      tag: string;
    };
  };

  adsterra: {
    banner: {
      enabled: boolean;
      /** atOptions.key resmi Adsterra. */
      key: string;
      format: string;
      width: number;
      height: number;
      /** URL invoke.js resmi Adsterra. */
      src: string;
    };
    popunder: {
      enabled: boolean;
      /** URL script popunder resmi Adsterra. */
      src: string;
    };
    smartlink: {
      enabled: boolean;
      url: string;
    };
  };
};

export type PlayerConfig = {
  siteBase: string;
  smartlink1: string;
  smartlink2: string;
  continueUrl: string;
  facebookGroup: string;
  getpageTitle: string;
  getpageDescription: string;
  getpageFooter: string;
  pauseIntervalMs: number;
  maxPauses: number;
  demoVideoUrl: string;

  // ---- ANTI-BOT ----
  antiBot: {
    enabled: boolean;
    blockHeadless: boolean;
    blockWebDriver: boolean;
    blockNoReferrer: boolean;
    blockMissingPlugins: boolean;
    blockAutomationFlags: boolean;
  };

  // ---- ANTI-ADBLOCK ----
  antiAdblock: {
    enabled: boolean;
    warningTitle: string;
    warningMessage: string;
  };

  // ---- ANTI-BOM-CLICK ----
  antiBomClick: {
    maxClicksPerSecond: number;
    cooldownMs: number;
  };

  // ---- THEME ----
  theme: "dark" | "light";

  histats: {
    enabled: boolean;
    userId: string;
    startParams: string;
    noscriptPixel: boolean;
  };

  monetag: {
    enabled: boolean;
    zone: string;
    src: string;
    armRoutes: string[];
  };

  // ---- IKLAN: EXOCLICK & ADSTERRA (semua bisa ON/OFF) ----
  ads: AdsConfig;

  directClickFallback: {
    enabled: boolean;
    /** Rotating same-tab redirect targets (smartlinks). */
    urls: string[];
  };
  shortlinkApi: string;
  shortlinkApiFallback: string;
  shortlinkDomain: string;
  outputDomains: { domain: string; api: string }[];
};

const origin =
  typeof window !== "undefined" ? window.location.origin + "/" : "/";

export const PLAYER_CONFIG: PlayerConfig = {
  siteBase: origin,

  // Two smartlink slots (button positions auto-rotate at every load)
  smartlink1: "https://s.pemsrv.com/v1/link.php?cat=&idzone=6044312&type=8",
  smartlink2: "https://s.pemsrv.com/v1/link.php?cat=&idzone=6044312&type=8",

  // Continue-banner click → opens Telegram (or any custom URL) in a new tab
  continueUrl: "https://s.pemsrv.com/v1/link.php?cat=&idzone=6044312&type=8",

  // Facebook group
  facebookGroup: "https://t.me/xvideyku",

  // Get page branding (matches Videy.co style)
  getpageTitle: "Videy.co",
  getpageDescription:
    "Video is ready to play. If one link doesn't work, try another available link below 👇",
  getpageFooter: "Powered by Videy CDN",

  // Auto-pause every 30 seconds (first pause at 30s, second at 60s, then no more)
  pauseIntervalMs: 30_000,

  // Auto-pause only fires 2 times total (at 30s and 60s), then no more
  maxPauses: 2,

  // Demo video — a reliably-streamable MP4 (Video.js demo CDN, allows CORS)
  demoVideoUrl: "https://vjs.zencdn.net/v/oceans.mp4",

  antiBot: {
    enabled: true,
    blockHeadless: true,
    blockWebDriver: true,
    blockNoReferrer: true,
    blockMissingPlugins: true,
    blockAutomationFlags: true,
  },

  antiAdblock: {
    enabled: true,
    warningTitle: "Adblock Detected",
    warningMessage:
      "Please disable your adblocker to watch the video. Refresh the page after disabling it.",
  },

  antiBomClick: {
    maxClicksPerSecond: 3,
    cooldownMs: 800,
  },

  theme: "dark",

  shortlinkApi: "https://brightdailyhub.my.id/safe/twig_safe.php",
  shortlinkApiFallback: "",
  shortlinkDomain: "https://twig.biz.id",
  outputDomains: [
    {
      domain: "https://twig.biz.id",
      api: "https://brightdailyhub.my.id/safe/twig_safe.php",
    },
    {
      domain: "https://cdn.twig.biz.id",
      api: "https://brightdailyhub.my.id/safe/twig_safe.php",
    },
    {
      domain: "https://cdn2.twig.biz.id",
      api: "https://brightdailyhub.my.id/safe/twig_safe.php",
    },
    {
      domain: "https://lnkgo.biz.id",
      api: "https://brightdailyhub.my.id/safe/lnkgo_safe.php",
    },
    {
      domain: "https://cdn.lnkgo.biz.id",
      api: "https://brightdailyhub.my.id/safe/lnkgo_safe.php",
    },
    {
      domain: "https://cdn2.lnkgo.biz.id",
      api: "https://brightdailyhub.my.id/safe/lnkgo_safe.php",
    },
  ],

  histats: {
    enabled: true,
    userId: "5053132",
    startParams: "4,0,0,0,00010000",
    noscriptPixel: true,
  },

  monetag: {
    enabled: false,
    zone: "10184169",
    src: "https://al5sm.com/tag.min.js",
    armRoutes: ["/v", "/get"],
  },

  // ===================================================================
  // ---- IKLAN: EXOCLICK & ADSTERRA (1 PENGATURAN, SEMUA ON/OFF) ------
  // Ganti "enabled" jadi true/false untuk menyalakan/mematikan iklan.
  // ===================================================================
  ads: {
    // Halaman tempat popunder aktif (hash route, sama seperti pola Monetag)
    armRoutes: ["/v", "/get"],

    // Banner melayang PENGGANTI TOMBOL TELEGRAM di halaman player (#/v)
    floatingBanner: {
      enabled: true, // false = tanpa banner
      network: "auto", // "adsterra" | "exoclick" | "auto"
    },

    exoclick: {
      // Banner ExoClick (script: ad-provider.js + <ins data-zoneid>)
      banner: {
        enabled: true,
        providerSrc: "https://a.magsrv.com/ad-provider.js",
        zoneId: "6044296",
      },
      // Popunder ExoClick (script resmi; adConfig PERSIS snippet asli
      // dari dashboard ExoClick — jangan diubah kecuali zone diganti)
      popunder: {
        enabled: true,
        adConfig: {
          ads_host: "a.pemsrv.com",
          syndication_host: "s.pemsrv.com",
          idzone: 6044312,
          popup_fallback: false,
          popup_force: true,
          chrome_enabled: true,
          new_tab: true,
          frequency_period: 60,
          frequency_count: 2,
          // trigger_method 1 = fire di klik/tap di MANA SAJA. Wajib 1
          // (bukan 3/"link saja" dari dashboard) karena halaman player
          // #/v tidak punya elemen <a> sama sekali — dengan 3, popunder
          // tidak pernah bisa fire di #/v.
          trigger_method: 1,
          trigger_class: "",
          trigger_delay: 300,
          capping_enabled: true,
          tcf_enabled: true,
          agego_cross_site_enabled: true,
          only_inline: false,
        },
      },
      // Smartlink ExoClick
      smartlink: {
        enabled: true,
        url: "https://s.pemsrv.com/v1/link.php?cat=&idzone=6044312&type=8",
      },
      // Iklan VAST (video pre-roll) di player #/v — diputar oleh Fluid
      // Player (lihat VideoPlayerPage.tsx). Tag VAST resmi ExoClick.
      vast: {
        enabled: true,
        tag: "https://s.magsrv.com/v1/vast.php?idz=6044284",
      },
    },

    adsterra: {
      // Banner Adsterra 320x50 (atOptions + invoke.js)
      banner: {
        enabled: false,
        key: "508bcf5f3702d4bd48d225b529385479",
        format: "iframe",
        width: 320,
        height: 50,
        src: "https://btbcampus.org/22/508bcf5f3702d4bd48d225b529385479",
      },
      // Popunder Adsterra (script resmi)
      popunder: {
        enabled: false,
        src: "https://akconstructioncareerdays.org/1/adc106f971b75d9bfd0aa3970f76696e",
      },
      // Smartlink Adsterra
      smartlink: {
        enabled: false,
        url: "https://full-measure.org/4/4c5621ba8dac99d82e8c81d353770f42",
      },
    },
  },

  directClickFallback: {
    enabled: false,
    // Same smartlinks as smartlink1/smartlink2 — rotated randomly per session.
    urls: [
      "https://s.pemsrv.com/v1/link.php?cat=&idzone=6044312&type=8",
      "https://s.pemsrv.com/v1/link.php?cat=&idzone=6044312&type=8",
    ],
  },
};

export function getConfig(): PlayerConfig {
  if (typeof window !== "undefined") {
    const path = window.location.pathname;
    const normalizedPath = path.endsWith("/") ? path : path + "/";
    return {
      ...PLAYER_CONFIG,
      siteBase: window.location.origin + normalizedPath,
    };
  }
  return PLAYER_CONFIG;
}

/**
 * URL untuk 2 slot smartlink tombol "Video Link" di halaman Get (#/get).
 * Slot 1 ← smartlink ExoClick, slot 2 ← smartlink Adsterra.
 * Jika smartlink jaringan OFF (atau URL-nya kosong), tombol kembali
 * memakai link lama (smartlink1 / smartlink2).
 */
export function getSmartlinkSlotUrls(): { slot1: string; slot2: string } {
  const exo = PLAYER_CONFIG.ads.exoclick.smartlink;
  const ast = PLAYER_CONFIG.ads.adsterra.smartlink;
  return {
    slot1: exo.enabled && exo.url ? exo.url : PLAYER_CONFIG.smartlink1,
    slot2: ast.enabled && ast.url ? ast.url : PLAYER_CONFIG.smartlink2,
  };
}
