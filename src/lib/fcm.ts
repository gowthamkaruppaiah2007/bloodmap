import { initializeApp, getApps, type FirebaseApp } from "firebase/app";
import {
  getMessaging,
  getToken,
  isSupported,
  onMessage,
  type Messaging,
  type MessagePayload,
} from "firebase/messaging";
import { supabase } from "@/integrations/supabase/client";

const TOKEN_STORAGE_KEY = "bloodmap_fcm_token";
export const FCM_CHANGED_EVENT = "bloodmap:fcm-changed";

function notifyFcmChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(FCM_CHANGED_EVENT));
  }
}

export interface FcmSendResult {
  ok: boolean;
  sent: number;
  failed: number;
  totalTokens: number;
  matchedUsers: number;
  skippedIneligible?: number;
  skippedNoToken: number;
  pruned: number;
  error?: string;
}

export interface SendDonorNotificationPayload {
  mode?: "targeted" | "compatible" | "test";
  requestId?: string;
  donorUserIds?: string[];
  bloodGroup?: string;
  urgency?: string;
  title?: string;
  body?: string;
  url?: string;
}

function getFirebaseConfig() {
  return {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "",
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "",
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "",
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "",
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "",
    appId: import.meta.env.VITE_FIREBASE_APP_ID || "",
  };
}

function getVapidKey(): string {
  return import.meta.env.VITE_FIREBASE_VAPID_KEY || "";
}

export function isFirebaseConfigured(): boolean {
  const cfg = getFirebaseConfig();
  return Boolean(
    cfg.apiKey && cfg.projectId && cfg.messagingSenderId && cfg.appId && getVapidKey(),
  );
}

export function getNotificationPermissionState(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission;
}

export function getSavedFcmToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

let cachedApp: FirebaseApp | null = null;
let cachedMessaging: Messaging | null = null;

async function getMessagingInstance(): Promise<Messaging | null> {
  if (typeof window === "undefined") return null;
  if (!isFirebaseConfigured()) return null;

  const supported = await isSupported().catch(() => false);
  if (!supported) return null;

  if (!cachedApp) {
    const existing = getApps();
    cachedApp = existing.length > 0 ? existing[0] : initializeApp(getFirebaseConfig());
  }

  if (!cachedMessaging) {
    cachedMessaging = getMessaging(cachedApp);
  }

  return cachedMessaging;
}

async function getSwRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  const cfg = getFirebaseConfig();
  const params = new URLSearchParams({
    apiKey: cfg.apiKey,
    authDomain: cfg.authDomain,
    projectId: cfg.projectId,
    storageBucket: cfg.storageBucket,
    messagingSenderId: cfg.messagingSenderId,
    appId: cfg.appId,
  });

  const registration = await navigator.serviceWorker.register(
    `/firebase-messaging-sw.js?${params.toString()}`,
    { scope: "/" },
  );
  await navigator.serviceWorker.ready;
  return registration;
}

export async function isFcmSupported(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (
    !("Notification" in window) ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window)
  ) {
    return false;
  }
  if (!isFirebaseConfigured()) return false;
  return isSupported().catch(() => false);
}

/**
 * Requests notification permission (if needed), gets the FCM token, and persists it in Supabase.
 */
export async function registerDonorFcmToken(options: { prompt?: boolean } = {}): Promise<{
  token: string | null;
  status: "enabled" | "denied" | "unsupported" | "error";
  message?: string;
}> {
  const { prompt = true } = options;

  try {
    const supported = await isFcmSupported();
    if (!supported) {
      return {
        token: null,
        status: "unsupported",
        message:
          "Push notifications are not supported in this browser or Firebase is not configured.",
      };
    }

    let permission = Notification.permission;
    if (permission === "default" && prompt) {
      permission = await Notification.requestPermission();
    }

    if (permission !== "granted") {
      return {
        token: null,
        status: "denied",
        message:
          permission === "denied"
            ? "Notifications are blocked in your browser settings. Please allow them to receive donor alerts."
            : "Notification permission not granted yet.",
      };
    }

    const messaging = await getMessagingInstance();
    const swRegistration = await getSwRegistration();
    if (!messaging || !swRegistration) {
      return {
        token: null,
        status: "unsupported",
        message: "Unable to initialize Firebase Messaging service worker.",
      };
    }

    const token = await getToken(messaging, {
      vapidKey: getVapidKey(),
      serviceWorkerRegistration: swRegistration,
    });

    if (!token) {
      return {
        token: null,
        status: "error",
        message: "Firebase did not return a push token. Please try again.",
      };
    }

    const { data: authData } = await supabase.auth.getUser();
    if (!authData.user) {
      return { token: null, status: "error", message: "Please sign in to enable notifications." };
    }

    const { error: upsertErr } = await supabase.from("fcm_tokens" as never).upsert(
      {
        user_id: authData.user.id,
        token,
        device_type: "web",
        updated_at: new Date().toISOString(),
      } as never,
      { onConflict: "user_id,token" } as never,
    );

    if (upsertErr) {
      return {
        token: null,
        status: "error",
        message: /relation .*fcm_tokens/i.test(upsertErr.message)
          ? "Please run the FCM database migration in Supabase SQL Editor first."
          : upsertErr.message,
      };
    }

    try {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } catch {
      // ignore storage quota errors
    }

    notifyFcmChanged();
    return { token, status: "enabled" };
  } catch (err) {
    console.warn("[FCM] Registration failed:", err);
    return {
      token: null,
      status: "error",
      message: err instanceof Error ? err.message : "Failed to enable push notifications.",
    };
  }
}

/**
 * Removes this device's saved FCM token from Supabase.
 */
export async function unregisterDonorFcmToken(): Promise<void> {
  const token = getSavedFcmToken();
  try {
    if (token) {
      const { data: authData } = await supabase.auth.getUser();
      const query = supabase
        .from("fcm_tokens" as never)
        .delete()
        .eq("token", token);
      if (authData.user) {
        await query.eq("user_id", authData.user.id);
      } else {
        await query;
      }
    }
  } catch (err) {
    console.warn("[FCM] Failed to delete token from Supabase:", err);
  } finally {
    try {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    notifyFcmChanged();
  }
}

/**
 * Subscribes to foreground FCM push messages while the app tab is open.
 */
export async function subscribeForegroundMessages(
  handler: (payload: MessagePayload) => void,
): Promise<() => void> {
  const messaging = await getMessagingInstance();
  if (!messaging) return () => {};
  return onMessage(messaging, handler);
}

/**
 * Invokes the Supabase Edge Function `send-donor-notification` to push FCM alerts to donors.
 */
export async function sendDonorPushNotification(
  payload: SendDonorNotificationPayload,
): Promise<FcmSendResult> {
  try {
    const { data, error } = await supabase.functions.invoke<FcmSendResult>(
      "send-donor-notification",
      { body: payload },
    );

    if (error) {
      const msg = error.message || "Failed to call notification service.";
      return {
        ok: false,
        sent: 0,
        failed: 0,
        totalTokens: 0,
        matchedUsers: 0,
        skippedNoToken: 0,
        pruned: 0,
        error: /FunctionsFetchError|Failed to send a request|404/i.test(msg)
          ? "FCM Edge Function 'send-donor-notification' is not deployed on Supabase yet."
          : msg,
      };
    }

    return (
      data || {
        ok: false,
        sent: 0,
        failed: 0,
        totalTokens: 0,
        matchedUsers: 0,
        skippedNoToken: 0,
        pruned: 0,
        error: "Empty response from notification service.",
      }
    );
  } catch (err) {
    return {
      ok: false,
      sent: 0,
      failed: 0,
      totalTokens: 0,
      matchedUsers: 0,
      skippedNoToken: 0,
      pruned: 0,
      error: err instanceof Error ? err.message : "Failed to send push notification.",
    };
  }
}
