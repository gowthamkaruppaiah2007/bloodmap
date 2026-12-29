import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import {
  getNotificationPermissionState,
  registerDonorFcmToken,
  subscribeForegroundMessages,
} from "@/lib/fcm";
import { playMatchSuccessSound, triggerMatchSuccessVibration } from "@/lib/device";

/**
 * Silently syncs the user's FCM push token if notification permission is already granted,
 * and shows live in-app toast alerts for foreground FCM messages.
 */
export default function FcmListener() {
  const { user } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!user) return;
    if (getNotificationPermissionState() === "granted") {
      void registerDonorFcmToken({ prompt: false });
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let unsubscribe: (() => void) | null = null;
    let cancelled = false;

    subscribeForegroundMessages((payload) => {
      const title = payload.notification?.title || payload.data?.title || "Urgent Blood Request";
      const body =
        payload.notification?.body || payload.data?.body || "Tap to view request details.";
      const url = payload.data?.url || "/requests";

      void triggerMatchSuccessVibration();
      playMatchSuccessSound();

      toast.info(title, {
        description: body,
        duration: 10000,
        action: {
          label: "View",
          onClick: () => navigate(url),
        },
      });
    })
      .then((unsub) => {
        if (cancelled) {
          unsub();
        } else {
          unsubscribe = unsub;
        }
      })
      .catch(() => {
        // Browser may not support FCM (e.g., private mode / unsupported platform)
      });

    return () => {
      cancelled = true;
      if (unsubscribe) unsubscribe();
    };
  }, [user, navigate]);

  return null;
}
