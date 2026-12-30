import { useCallback, useEffect, useId, useState } from "react";
import {
  Bell,
  BellOff,
  BellRing,
  Loader2,
  Send,
  CheckCircle2,
  AlertTriangle,
  Check,
  X,
  Droplet,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  FCM_CHANGED_EVENT,
  getNotificationPermissionState,
  getSavedFcmToken,
  isFirebaseConfigured,
  registerDonorFcmToken,
  sendDonorPushNotification,
  unregisterDonorFcmToken,
} from "@/lib/fcm";
import {
  DONOR_ALERTS_CHANGED_EVENT,
  respondToDonorAlert,
  type DonorAlert,
} from "@/lib/donor-alerts";
import { playMatchSuccessSound, triggerHaptic, triggerMatchSuccessVibration } from "@/lib/device";

export default function NotificationBell({ mobile = false }: { mobile?: boolean }) {
  const { user } = useAuth();
  const instanceId = useId();
  const [open, setOpen] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const [hasToken, setHasToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [incomingAlerts, setIncomingAlerts] = useState<DonorAlert[]>([]);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [donorDisplayName, setDonorDisplayName] = useState<string>("");
  const configured = isFirebaseConfigured();

  const syncState = useCallback(() => {
    setPermission(getNotificationPermissionState());
    setHasToken(Boolean(getSavedFcmToken()));
  }, []);

  const loadIncomingAlerts = useCallback(async () => {
    if (!user) {
      setIncomingAlerts([]);
      return;
    }
    try {
      const [{ data: alertsData }, { data: donorData }] = await Promise.all([
        supabase
          .from("donor_alerts" as never)
          .select("*")
          .eq("donor_user_id", user.id)
          .eq("status", "pending")
          .order("updated_at", { ascending: false }),
        supabase.from("donors").select("full_name").eq("user_id", user.id).maybeSingle(),
      ]);
      setIncomingAlerts((alertsData as DonorAlert[] | null) || []);
      if (donorData?.full_name) {
        setDonorDisplayName(donorData.full_name);
      }
    } catch {
      // ignore if table/RLS unavailable
    }
  }, [user]);

  useEffect(() => {
    syncState();
    window.addEventListener(FCM_CHANGED_EVENT, syncState);
    return () => window.removeEventListener(FCM_CHANGED_EVENT, syncState);
  }, [syncState]);

  useEffect(() => {
    void loadIncomingAlerts();
    window.addEventListener(DONOR_ALERTS_CHANGED_EVENT, loadIncomingAlerts);
    if (!user) {
      return () => window.removeEventListener(DONOR_ALERTS_CHANGED_EVENT, loadIncomingAlerts);
    }

    const chName = `donor-alerts-incoming-${user.id}-${mobile ? "m" : "d"}-${instanceId.replace(/[^a-zA-Z0-9_-]/g, "")}-${Date.now()}`;
    const ch = supabase.channel(chName);
    try {
      ch.on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "donor_alerts",
          filter: `donor_user_id=eq.${user.id}`,
        },
        (payload) => {
          void loadIncomingAlerts();
          if (payload.eventType === "INSERT" || payload.eventType === "UPDATE") {
            const row = payload.new as Partial<DonorAlert>;
            if (row?.status === "pending") {
              void triggerMatchSuccessVibration();
              playMatchSuccessSound();
            }
          }
        },
      ).subscribe();
    } catch (err) {
      console.warn("[NotificationBell] Realtime subscribe skipped:", err);
    }

    return () => {
      window.removeEventListener(DONOR_ALERTS_CHANGED_EVENT, loadIncomingAlerts);
      void supabase.removeChannel(ch);
    };
  }, [user, loadIncomingAlerts, mobile, instanceId]);

  const isEnabled = permission === "granted" && hasToken;
  const pendingCount = incomingAlerts.length;

  async function handleEnable() {
    triggerHaptic();
    setBusy(true);
    try {
      const res = await registerDonorFcmToken({ prompt: true });
      syncState();
      if (res.status === "enabled" && res.token) {
        toast.success("Notifications turned ON! You'll get instant blood request alerts.");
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
      syncState();
      toast.message("Notifications turned OFF on this device.");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggle(checked: boolean) {
    if (busy) return;
    if (checked) {
      await handleEnable();
    } else {
      await handleDisable();
    }
  }

  async function handleTest() {
    triggerHaptic();
    setTesting(true);
    try {
      const res = await sendDonorPushNotification({ mode: "test" });
      if (res.ok && res.sent > 0) {
        toast.success("Test FCM notification sent to your device!");
      } else if (res.ok && res.sent === 0) {
        toast.warning("No active token found. Try turning notifications OFF and ON again.");
      } else {
        toast.error(res.error || "Failed to send test notification.");
      }
    } finally {
      setTesting(false);
    }
  }

  async function handleRespond(alert: DonorAlert, status: "accepted" | "declined") {
    if (respondingId) return;
    triggerHaptic();
    setRespondingId(alert.id);
    try {
      const fallbackName =
        donorDisplayName || (user?.user_metadata?.full_name as string) || "Donor";
      const res = await respondToDonorAlert(alert, status, fallbackName);
      if (!res.ok) {
        toast.error(res.error || "Failed to update request.");
        return;
      }
      setIncomingAlerts((prev) => prev.filter((item) => item.id !== alert.id));
      if (status === "accepted") {
        void triggerMatchSuccessVibration();
        playMatchSuccessSound();
        toast.success(
          `Accepted! Your WhatsApp number is now visible to ${alert.requester_name || "the requester"}.`,
        );
      } else {
        toast.message("Request declined. Your WhatsApp number stays hidden.");
      }
    } finally {
      setRespondingId(null);
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          syncState();
          void loadIncomingAlerts();
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={
            pendingCount > 0
              ? `${pendingCount} incoming blood alerts`
              : isEnabled
                ? "Notifications ON"
                : "Turn on notifications"
          }
          title={
            pendingCount > 0
              ? `${pendingCount} incoming blood alerts`
              : isEnabled
                ? "Notifications ON"
                : "Notifications OFF — Click to turn on"
          }
          className={`relative rounded-xl ${mobile ? "w-10 h-10" : "w-9 h-9"}`}
        >
          {isEnabled ? (
            <BellRing className={`${mobile ? "w-5 h-5" : "w-4 h-4"} text-emerald-600`} />
          ) : permission === "denied" ? (
            <BellOff className={`${mobile ? "w-5 h-5" : "w-4 h-4"} text-destructive`} />
          ) : (
            <Bell className={`${mobile ? "w-5 h-5" : "w-4 h-4"} text-primary`} />
          )}

          {pendingCount > 0 ? (
            <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-extrabold flex items-center justify-center ring-2 ring-background animate-pulse">
              {pendingCount > 9 ? "9+" : pendingCount}
            </span>
          ) : isEnabled ? (
            <span
              className={`absolute rounded-full bg-emerald-500 ring-2 ring-background ${
                mobile ? "top-2 right-2 w-2 h-2" : "top-1.5 right-1.5 w-2 h-2"
              }`}
            />
          ) : permission !== "denied" ? (
            <span
              className={`absolute rounded-full bg-primary/80 ring-2 ring-background ${
                mobile ? "top-2 right-2 w-2 h-2" : "top-1.5 right-1.5 w-2 h-2"
              }`}
            />
          ) : null}
        </Button>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={8}
        className="w-[330px] sm:w-[360px] rounded-2xl p-4 shadow-2xl max-h-[82vh] overflow-y-auto"
      >
        <div className="space-y-4">
          {/* Header with live status pill */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  isEnabled
                    ? "bg-emerald-500/15 text-emerald-600"
                    : permission === "denied"
                      ? "bg-destructive/10 text-destructive"
                      : "bg-primary/10 text-primary"
                }`}
              >
                {isEnabled ? (
                  <BellRing className="w-5 h-5" />
                ) : permission === "denied" ? (
                  <BellOff className="w-5 h-5" />
                ) : (
                  <Bell className="w-5 h-5" />
                )}
              </div>
              <div>
                <h4 className="text-sm font-bold text-foreground leading-tight">
                  Blood Donor Alerts
                </h4>
                <span
                  className={`inline-block mt-0.5 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                    isEnabled
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                      : permission === "denied"
                        ? "bg-destructive/15 text-destructive"
                        : "bg-muted text-muted-foreground"
                  }`}
                >
                  {isEnabled
                    ? "ON · Active"
                    : permission === "denied"
                      ? "Blocked"
                      : !configured
                        ? "Config Missing"
                        : permission === "unsupported"
                          ? "Unsupported"
                          : "OFF"}
                </span>
              </div>
            </div>

            <Switch
              checked={isEnabled}
              disabled={
                busy || !configured || permission === "unsupported" || permission === "denied"
              }
              onCheckedChange={handleToggle}
              aria-label="Toggle push notifications"
            />
          </div>

          {/* Incoming Blood Donation Requests (Accept reveals WhatsApp number!) */}
          {incomingAlerts.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-border/70">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-primary flex items-center gap-1.5">
                  <Droplet className="w-3.5 h-3.5 fill-primary" />
                  Incoming Requests
                </span>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-red-500/10 text-red-600">
                  {incomingAlerts.length} pending
                </span>
              </div>

              <div className="space-y-2.5">
                {incomingAlerts.map((alert) => {
                  const busyRow = respondingId === alert.id;
                  return (
                    <div
                      key={alert.id}
                      className="rounded-2xl border border-primary/20 bg-primary/5 p-3 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-foreground truncate">
                            {alert.requester_name || "Blood Requester"}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {new Date(alert.updated_at || alert.created_at).toLocaleString(
                              undefined,
                              { dateStyle: "short", timeStyle: "short" },
                            )}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-primary text-primary-foreground text-[11px] font-extrabold shrink-0">
                          {alert.blood_group}
                        </span>
                      </div>

                      {alert.message && (
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          {alert.message}
                        </p>
                      )}

                      <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                        Accepting shares your WhatsApp number with this requester.
                      </p>

                      <div className="grid grid-cols-2 gap-2">
                        <Button
                          type="button"
                          size="sm"
                          disabled={busyRow}
                          onClick={() => handleRespond(alert, "accepted")}
                          className="h-9 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                        >
                          {busyRow ? (
                            <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                          ) : (
                            <Check className="w-3.5 h-3.5 mr-1" />
                          )}
                          Accept
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busyRow}
                          onClick={() => handleRespond(alert, "declined")}
                          className="h-9 rounded-xl font-semibold text-destructive hover:bg-destructive/10 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5 mr-1" />
                          Decline
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* FCM Description / Guidance */}
          <div className="pt-2 border-t border-border/70 space-y-3">
            {!configured ? (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 text-xs text-amber-800 dark:text-amber-300 flex gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Firebase keys not loaded yet. Restart the dev server (<code>npm run dev</code>) or
                  set <code>VITE_FIREBASE_*</code> env vars.
                </span>
              </div>
            ) : permission === "denied" ? (
              <div className="rounded-xl bg-destructive/10 border border-destructive/20 p-3 text-xs text-destructive space-y-1">
                <div className="font-semibold">Browser blocked notifications</div>
                <p className="text-destructive/90">
                  Click the lock/tune icon in your browser address bar → set{" "}
                  <strong>Notifications</strong> to <strong>Allow</strong>, then refresh this page.
                </p>
              </div>
            ) : isEnabled ? (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/20 p-2.5 text-xs text-emerald-700 dark:text-emerald-400 flex gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>Push alerts are active on this device.</span>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground leading-relaxed">
                Turn ON notifications to get instant emergency blood request alerts on this device
                even when the tab is closed.
              </p>
            )}

            {/* Action Buttons */}
            <div className="flex flex-col gap-2">
              {isEnabled ? (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={testing}
                    onClick={handleTest}
                    className="flex-1 rounded-xl"
                  >
                    {testing ? (
                      <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5 mr-1.5" />
                    )}
                    Send Test Alert
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={handleDisable}
                    className="text-muted-foreground hover:text-destructive rounded-xl"
                  >
                    {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Turn OFF"}
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={
                    busy || !configured || permission === "unsupported" || permission === "denied"
                  }
                  onClick={handleEnable}
                  className="w-full gradient-hero text-white font-bold rounded-xl shadow-glow"
                >
                  {busy ? (
                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                  ) : (
                    <BellRing className="w-4 h-4 mr-1.5" />
                  )}
                  Turn ON Notifications
                </Button>
              )}
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
