import { useEffect, useState } from "react";
import { Bell, BellOff, BellRing, Loader2, Send, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  FCM_CHANGED_EVENT,
  getNotificationPermissionState,
  getSavedFcmToken,
  isFirebaseConfigured,
  registerDonorFcmToken,
  sendDonorPushNotification,
  unregisterDonorFcmToken,
} from "@/lib/fcm";
import { triggerHaptic } from "@/lib/device";

export default function PushAlertsCard() {
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const [hasToken, setHasToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const configured = isFirebaseConfigured();

  useEffect(() => {
    const sync = () => {
      setPermission(getNotificationPermissionState());
      setHasToken(Boolean(getSavedFcmToken()));
    };
    sync();
    window.addEventListener(FCM_CHANGED_EVENT, sync);
    return () => window.removeEventListener(FCM_CHANGED_EVENT, sync);
  }, []);

  const isEnabled = permission === "granted" && hasToken;

  async function handleEnable() {
    triggerHaptic();
    setBusy(true);
    try {
      const res = await registerDonorFcmToken({ prompt: true });
      setPermission(getNotificationPermissionState());
      if (res.status === "enabled" && res.token) {
        setHasToken(true);
        toast.success("FCM Push Alerts enabled! You'll get instant blood request notifications.");
      } else {
        toast.error(res.message || "Could not enable push notifications.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable() {
    triggerHaptic();
    setBusy(true);
    try {
      await unregisterDonorFcmToken();
      setHasToken(false);
      toast.message("Push alerts disabled on this device.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSendTest() {
    triggerHaptic();
    setTesting(true);
    try {
      const res = await sendDonorPushNotification({ mode: "test" });
      if (res.ok && res.sent > 0) {
        toast.success("Test FCM push notification sent to your device!");
      } else if (res.ok && res.sent === 0) {
        toast.warning("No active FCM token found for this device. Try enabling alerts again.");
      } else {
        toast.error(res.error || "Failed to send test notification.");
      }
    } finally {
      setTesting(false);
    }
  }

  return (
    <section className="glass-card rounded-3xl p-5 sm:p-6 border border-border/80 shadow-md space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div
            className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
              isEnabled
                ? "bg-emerald-500/15 text-emerald-600"
                : permission === "denied"
                  ? "bg-destructive/10 text-destructive"
                  : "bg-primary/10 text-primary"
            }`}
          >
            {isEnabled ? (
              <BellRing className="w-6 h-6" />
            ) : permission === "denied" ? (
              <BellOff className="w-6 h-6" />
            ) : (
              <Bell className="w-6 h-6" />
            )}
          </div>

          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-bold text-foreground text-base sm:text-lg">
                Emergency Push Alerts (FCM)
              </h3>
              <span
                className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full ${
                  isEnabled
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                    : permission === "denied"
                      ? "bg-destructive/15 text-destructive"
                      : "bg-muted text-muted-foreground"
                }`}
              >
                {isEnabled
                  ? "Active"
                  : permission === "denied"
                    ? "Blocked"
                    : permission === "unsupported"
                      ? "Unsupported"
                      : "Off"}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground max-w-xl">
              {!configured
                ? "Firebase Cloud Messaging keys are missing in this build environment."
                : permission === "denied"
                  ? "Notifications are blocked in your browser settings. Re-enable them in site permissions to receive urgent donor alerts."
                  : isEnabled
                    ? "You're registered to receive instant Firebase push notifications when a matching blood request needs your help."
                    : "Turn on push notifications to get instant alerts when someone nearby urgently needs your blood group."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isEnabled ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleSendTest}
                disabled={testing}
                className="rounded-xl"
              >
                {testing ? (
                  <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                ) : (
                  <Send className="w-4 h-4 mr-1.5" />
                )}
                Send Test Alert
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleDisable}
                disabled={busy}
                className="text-muted-foreground hover:text-destructive rounded-xl"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "Disable"}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={busy || !configured || permission === "unsupported"}
              onClick={handleEnable}
              className="gradient-hero text-white shadow-glow rounded-xl font-semibold px-4"
            >
              {busy ? (
                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
              ) : (
                <BellRing className="w-4 h-4 mr-1.5" />
              )}
              Enable Push Alerts
            </Button>
          )}
        </div>
      </div>

      {isEnabled && (
        <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3 py-2">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>Device token synced with BloodMap AI via Firebase Cloud Messaging.</span>
        </div>
      )}
    </section>
  );
}
