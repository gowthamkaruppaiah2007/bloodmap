import { Capacitor } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";
import { StatusBar, Style } from "@capacitor/status-bar";
import { SplashScreen } from "@capacitor/splash-screen";
import { App as CapApp } from "@capacitor/app";
import { Haptics, ImpactStyle, NotificationType } from "@capacitor/haptics";

export interface Coordinates {
  lat: number;
  lng: number;
}

let mobileAppInitialized = false;
let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  try {
    if (typeof window === "undefined") return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === "suspended") {
      void sharedAudioCtx.resume();
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

/**
 * Checks whether the application is running inside a native mobile container (iOS / Android)
 */
export function isNativeMobile(): boolean {
  return Capacitor.isNativePlatform();
}

function formatGeolocationError(err: GeolocationPositionError | Error | unknown): string {
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code?: number }).code;
    if (code === 1) {
      return "Location permission denied. Please enable location access in your browser/device settings.";
    }
    if (code === 2) {
      return "Location unavailable. Please check that GPS/Location Services are turned on.";
    }
    if (code === 3) {
      return "Location request timed out. Please try again or move to an open area.";
    }
  }
  if (err instanceof Error && err.message) return err.message;
  return "Failed to retrieve coordinates.";
}

function requestBrowserPosition(options: PositionOptions): Promise<Coordinates> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("Geolocation is not supported on this device/browser."));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          reject(new Error("Received invalid GPS coordinates."));
          return;
        }
        resolve({ lat, lng });
      },
      (err) => reject(err),
      options,
    );
  });
}

/**
 * Gets coordinates using native mobile GPS (Capacitor) or browser Geolocation API
 * with an automatic low-accuracy fallback when high-accuracy GPS times out.
 */
export async function getCurrentCoordinates(): Promise<Coordinates> {
  if (isNativeMobile()) {
    try {
      const status = await Geolocation.checkPermissions();
      if (status.location !== "granted") {
        const req = await Geolocation.requestPermissions();
        if (req.location !== "granted") {
          const permErr = new Error(
            "Location permission denied. Please enable location access in your device settings.",
          );
          (permErr as Error & { code?: number }).code = 1;
          throw permErr;
        }
      }

      try {
        const position = await Geolocation.getCurrentPosition({
          enableHighAccuracy: true,
          timeout: 12000,
          maximumAge: 10000,
        });
        return { lat: position.coords.latitude, lng: position.coords.longitude };
      } catch {
        // Fallback to network/low-accuracy location on native devices indoors
        const position = await Geolocation.getCurrentPosition({
          enableHighAccuracy: false,
          timeout: 10000,
          maximumAge: 60000,
        });
        return { lat: position.coords.latitude, lng: position.coords.longitude };
      }
    } catch (err) {
      if ((err as { code?: number })?.code === 1) {
        throw err;
      }
      console.warn("Native geolocation error, falling back to navigator.geolocation:", err);
    }
  }

  // Browser Geolocation API with automatic low-accuracy fallback on timeout/unavailable
  try {
    return await requestBrowserPosition({
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 30000,
    });
  } catch (err) {
    const code = (err as { code?: number })?.code;
    if (code === 1) {
      throw new Error(formatGeolocationError(err));
    }
    try {
      return await requestBrowserPosition({
        enableHighAccuracy: false,
        timeout: 10000,
        maximumAge: 60000,
      });
    } catch (fallbackErr) {
      throw new Error(formatGeolocationError(fallbackErr));
    }
  }
}

/**
 * Initializes mobile device behaviors: StatusBar, SplashScreen, and Android back button navigation
 */
export async function initializeMobileApp() {
  if (!isNativeMobile() || mobileAppInitialized) return;
  mobileAppInitialized = true;

  try {
    // Hide splash screen after React app boots
    await SplashScreen.hide();

    // Style native status bar with BloodMap brand theme
    await StatusBar.setStyle({ style: Style.Dark });
    await StatusBar.setBackgroundColor({ color: "#dc2626" });

    // Handle native hardware back button (Android)
    await CapApp.addListener("backButton", ({ canGoBack }) => {
      if (canGoBack) {
        window.history.back();
      } else {
        CapApp.exitApp();
      }
    });
  } catch (err) {
    console.warn("Mobile app native initialization warning:", err);
  }
}

/**
 * Triggers native haptic tactile vibration feedback
 */
export async function triggerHaptic(style: ImpactStyle = ImpactStyle.Light) {
  if (!isNativeMobile()) return;
  try {
    await Haptics.impact({ style });
  } catch {
    // Graceful silence on unsupported devices
  }
}

/**
 * Triggers tactile vibration on both native mobile apps (Capacitor Haptics)
 * and supporting mobile web browsers (Web Vibration API).
 */
export async function triggerVibration(
  pattern: number | number[] = 60,
  style: ImpactStyle = ImpactStyle.Medium,
) {
  if (isNativeMobile()) {
    try {
      await Haptics.impact({ style });
      return;
    } catch {
      // fall through to web vibration API
    }
  }

  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(pattern);
    }
  } catch {
    // Graceful silence on unsupported browsers
  }
}

/**
 * Triggers a celebratory success vibration pattern (e.g. when AI donor matches are found).
 */
export async function triggerMatchSuccessVibration() {
  if (isNativeMobile()) {
    try {
      await Haptics.notification({ type: NotificationType.Success });
      return;
    } catch {
      // fall through to web vibration API
    }
  }

  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate([80, 50, 120]);
    }
  } catch {
    // Graceful silence on unsupported browsers
  }
}

/**
 * Plays a realistic low-frequency haptic/vibration buzz using the Web Audio API.
 * Works on desktop browsers, mobile web, and Capacitor WebViews with zero external files.
 */
export function playVibrationSound(durationMs: number = 120, volume: number = 0.14) {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const dur = Math.max(0.04, durationMs / 1000);

    // Core motor hum (low-frequency triangle wave for tactile buzz character)
    const carrier = ctx.createOscillator();
    carrier.type = "triangle";
    carrier.frequency.setValueAtTime(125, now);
    carrier.frequency.exponentialRampToValueAtTime(98, now + dur);

    // Amplitude-modulation tremor (~28 Hz) to mimic phone vibration motor rattle
    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.setValueAtTime(28, now);

    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(volume * 0.45, now);

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.linearRampToValueAtTime(volume, now + 0.015);
    masterGain.gain.setValueAtTime(volume * 0.9, Math.max(now + 0.02, now + dur - 0.025));
    masterGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    lfo.connect(lfoGain);
    lfoGain.connect(masterGain.gain);
    carrier.connect(masterGain);
    masterGain.connect(ctx.destination);

    carrier.start(now);
    lfo.start(now);
    carrier.stop(now + dur + 0.02);
    lfo.stop(now + dur + 0.02);
  } catch {
    // Graceful silence if audio playback is blocked
  }
}

/**
 * Plays a soft radar-scan pulse combined with a light vibration buzz.
 */
export function playScanPulseSound() {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;

    // Subtle vibration motor tick
    playVibrationSound(85, 0.11);

    // Gentle high-tech radar sonar blip
    const ping = ctx.createOscillator();
    ping.type = "sine";
    ping.frequency.setValueAtTime(520, now);
    ping.frequency.exponentialRampToValueAtTime(660, now + 0.14);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.06, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    ping.connect(gain);
    gain.connect(ctx.destination);

    ping.start(now);
    ping.stop(now + 0.2);
  } catch {
    // Graceful silence
  }
}

/**
 * Plays a crisp celebratory chime + buzz when AI donor matches are revealed.
 */
export function playMatchSuccessSound() {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    playVibrationSound(95, 0.12);

    const notes = [
      { freq: 523.25, start: 0, dur: 0.16 }, // C5
      { freq: 659.25, start: 0.09, dur: 0.18 }, // E5
      { freq: 783.99, start: 0.18, dur: 0.28 }, // G5
    ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(n.freq, now + n.start);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.linearRampToValueAtTime(0.08, now + n.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }
  } catch {
    // Graceful silence
  }
}

/**
 * Plays a gentle descending alert tone + buzz when screening returns Not Eligible.
 */
export function playNotEligibleSound() {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    playVibrationSound(140, 0.14);

    const notes = [
      { freq: 349.23, start: 0, dur: 0.18 }, // F4
      { freq: 277.18, start: 0.14, dur: 0.28 }, // C#4
    ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(n.freq, now + n.start);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.linearRampToValueAtTime(0.08, now + n.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }
  } catch {
    // Graceful silence
  }
}
