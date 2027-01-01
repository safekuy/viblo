// Deklarasi tipe minimal untuk paket npm "fluid-player" (v3) — paket ini
// tidak menyertakan tipe TypeScript bawaan. Hanya API yang dipakai
// proyek ini yang dideklarasikan (lihat VideoPlayerPage.tsx).
// Referensi API: https://docs.fluidplayer.com/
declare module "fluid-player" {
  /** Satu entri iklan di vastOptions.adList (roll + tag VAST). */
  export interface FluidPlayerAdListItem {
    /** "preRoll" | "midRoll" | "postRoll" | "onPauseRoll" */
    roll: string;
    /** URL tag VAST. */
    vastTag: string;
    /** Posisi mid-roll dalam detik (hanya untuk roll "midRoll"). */
    timer?: number;
  }

  export interface FluidPlayerOptions {
    layoutControls?: {
      autoPlay?: boolean;
      fillToContainer?: boolean;
      doubleclickFullscreen?: boolean;
      keyboardControl?: boolean;
      [key: string]: unknown;
    };
    vastOptions?: {
      adList?: FluidPlayerAdListItem[];
      adText?: string | null;
      adTextPosition?: string;
      adCTAText?: string | null;
      adClickable?: boolean;
      vastTimeout?: number;
      showProgressbarMarkers?: boolean;
      allowVPAID?: boolean;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  }

  /** Antarmuka publik yang dikembalikan fluidPlayer(). */
  export interface FluidPlayerInstance {
    play(): unknown;
    pause(): unknown;
    skipTo(position: number): unknown;
    setVolume(volume: number): unknown;
    setPlaybackSpeed(speed: number): unknown;
    toggleControlBar(state?: boolean): unknown;
    toggleFullScreen(state?: boolean): unknown;
    toggleMiniPlayer(state?: boolean): unknown;
    destroy(): unknown;
    on(event: string, callback: () => void): unknown;
    setDebug(value: boolean): void;
    dashInstance(): unknown;
    hlsInstance(): unknown;
  }

  /**
   * Inisialisasi Fluid Player pada elemen <video>.
   * Target bisa ID elemen atau referensi HTMLVideoElement langsung
   * (aman untuk React: elemen dibuat manual di luar JSX).
   */
  export default function fluidPlayer(
    target: string | HTMLVideoElement,
    options?: FluidPlayerOptions
  ): FluidPlayerInstance;
}
