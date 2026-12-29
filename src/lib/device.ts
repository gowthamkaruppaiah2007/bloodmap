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
