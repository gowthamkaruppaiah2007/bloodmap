import { supabase } from "@/integrations/supabase/client";
import type { Donor } from "@/lib/donors";
import { sendDonorPushNotification } from "@/lib/fcm";

export const NEARBY_RADIUS_KM = 50;
export const DONOR_ALERTS_CHANGED_EVENT = "bloodmap:donor-alerts-changed";

export type DonorAlertStatus = "pending" | "accepted" | "declined";

export interface DonorAlert {
  id: string;
  requester_id: string;
  requester_name: string | null;
  donor_id: string;
  donor_user_id: string;
  blood_group: string;
  message: string | null;
  status: DonorAlertStatus;
  created_at: string;
  updated_at: string;
}

export function notifyDonorAlertsChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(DONOR_ALERTS_CHANGED_EVENT));
  }
}

/**
 * Sends a blood donation notification request to a donor (saved in `donor_alerts`
 * + dispatched as an FCM push notification). The donor's WhatsApp number remains
 * hidden until they accept.
 */
export async function sendDonorAlert({
  donor,
  requesterId,
  requesterName,
  customMessage,
}: {
  donor: Donor;
  requesterId: string;
  requesterName: string;
  customMessage?: string;
}): Promise<{ alert: DonorAlert | null; fcmSent: number; fcmError?: string; error?: string }> {
  const safeName = requesterName.trim() || "Someone nearby";
  const message =
    customMessage?.trim() ||
    `${safeName} urgently needs ${donor.blood_group} blood. Open the notification bell to Accept & share your WhatsApp contact.`;

  const { data, error } = await supabase
    .from("donor_alerts" as never)
    .upsert(
      {
        requester_id: requesterId,
        requester_name: safeName,
        donor_id: donor.id,
        donor_user_id: donor.user_id,
        blood_group: donor.blood_group,
        message,
        status: "pending",
        updated_at: new Date().toISOString(),
      } as never,
      { onConflict: "requester_id,donor_id" } as never,
    )
    .select("*")
    .single();

  if (error || !data) {
    return {
      alert: null,
      fcmSent: 0,
      error: error?.message || "Failed to create donor notification.",
    };
  }

  notifyDonorAlertsChanged();

  // Best-effort FCM push notification to the donor's device(s)
  const fcmRes = await sendDonorPushNotification({
    mode: "targeted",
    donorUserIds: [donor.user_id],
    bloodGroup: donor.blood_group,
    urgency: "high",
    title: `Urgent ${donor.blood_group} Blood Alert`,
    body: `${safeName} needs ${donor.blood_group} blood. Tap the bell icon to Accept or Decline.`,
    url: "/home",
  });

  return {
    alert: data as DonorAlert,
    fcmSent: fcmRes.sent,
    fcmError: fcmRes.ok ? undefined : fcmRes.error,
  };
}

/**
 * Accepts or declines an incoming donor alert. Accepting unlocks the donor's
 * WhatsApp number for the requester and notifies them via FCM push.
 */
export async function respondToDonorAlert(
  alert: DonorAlert,
  status: "accepted" | "declined",
  donorName?: string,
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabase
    .from("donor_alerts" as never)
    .update({ status, updated_at: new Date().toISOString() } as never)
    .eq("id", alert.id);

  if (error) {
    return { ok: false, error: error.message };
  }

  notifyDonorAlertsChanged();

  // Notify the requester back via FCM push (best effort)
  const label = donorName?.trim() || "A donor";
  void sendDonorPushNotification({
    mode: "targeted",
    donorUserIds: [alert.requester_id],
    bloodGroup: alert.blood_group,
    urgency: status === "accepted" ? "high" : "normal",
    title:
      status === "accepted"
        ? `${label} accepted your ${alert.blood_group} request!`
        : `${label} declined your ${alert.blood_group} request`,
    body:
      status === "accepted"
        ? "Open BloodMap AI Home to view their WhatsApp number and contact them."
        : "Try notifying another available donor within 50 km.",
    url: "/home",
  });

  return { ok: true };
}
