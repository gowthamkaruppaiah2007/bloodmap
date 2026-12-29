// Supabase Edge Function: send-donor-notification
// Sends push notifications to donors via Firebase Cloud Messaging (FCM HTTP v1 API).
//
// Required Supabase secret:
//   FIREBASE_SERVICE_ACCOUNT  -> Raw JSON (or base64 JSON) of your Firebase service account
// Automatically provided by Supabase runtime:
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const BLOOD_COMPATIBILITY: Record<string, string[]> = {
  "O-": ["O-"],
  "O+": ["O-", "O+"],
  "A-": ["O-", "A-"],
  "A+": ["O-", "O+", "A-", "A+"],
  "B-": ["O-", "B-"],
  "B+": ["O-", "O+", "B-", "B+"],
  "AB-": ["O-", "A-", "B-", "AB-"],
  "AB+": ["O-", "O+", "A-", "A+", "B-", "B+", "AB-", "AB+"],
};

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

interface NotificationRequestBody {
  mode?: "targeted" | "compatible" | "test";
  requestId?: string;
  donorUserIds?: string[];
  bloodGroup?: string;
  urgency?: string;
  title?: string;
  body?: string;
  url?: string;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function parseServiceAccount(raw: string): ServiceAccount {
  let cleaned = raw.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1);
  }

  let parsed: ServiceAccount;
  try {
    parsed = JSON.parse(cleaned) as ServiceAccount;
  } catch {
    parsed = JSON.parse(atob(cleaned)) as ServiceAccount;
  }

  if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT is missing project_id, client_email, or private_key.");
  }

  parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
  return parsed;
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getGoogleAccessToken(sa: ServiceAccount): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: sa.token_uri || "https://oauth2.googleapis.com/token",
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );

  const unsignedJwt = `${header}.${claim}`;
  const keyBuffer = pemToArrayBuffer(sa.private_key);
  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    keyBuffer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(unsignedJwt),
  );
  const signedJwt = `${unsignedJwt}.${base64UrlEncode(new Uint8Array(signature))}`;

  const tokenRes = await fetch(sa.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: signedJwt,
    }),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(`Failed to obtain Google OAuth2 token: ${tokenRes.status} ${errText}`);
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) {
    throw new Error("Google OAuth2 response did not include access_token.");
  }

  return tokenData.access_token;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseAnonKey =
      Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    const supabaseServiceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const rawServiceAccount = Deno.env.get("FIREBASE_SERVICE_ACCOUNT");

    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceRoleKey) {
      return jsonResponse({ ok: false, error: "Missing Supabase runtime environment keys." }, 500);
    }

    if (!rawServiceAccount) {
      return jsonResponse(
        {
          ok: false,
          error:
            "FIREBASE_SERVICE_ACCOUNT secret is not set in Supabase Edge Function secrets.",
        },
        500,
      );
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return jsonResponse({ ok: false, error: "Missing Authorization header." }, 401);
    }

    // Verify caller identity
    const callerClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: userErr,
    } = await callerClient.auth.getUser();

    if (userErr || !user) {
      return jsonResponse({ ok: false, error: "Unauthorized caller." }, 401);
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey);
    const payload = (await req.json()) as NotificationRequestBody;
    const mode = payload.mode || "targeted";
    const requestId = payload.requestId || "";
    const urgency = (payload.urgency || "high").toLowerCase();
    const targetUrl =
      payload.url || (requestId ? `/requests/${requestId}` : "/requests");

    let title = payload.title?.trim() || "BloodMap AI Alert";
    let body = payload.body?.trim() || "An urgent blood request needs your help.";
    let recipientBloodGroup = payload.bloodGroup?.trim() || "";
    let targetUserIds: string[] = [];
    let skippedIneligible = 0;

    if (mode === "test") {
      targetUserIds = [user.id];
      title = payload.title?.trim() || "BloodMap AI · Notifications Active";
      body =
        payload.body?.trim() ||
        "Your device is ready to receive instant emergency blood donor alerts!";
    } else {
      // If a requestId is provided, verify ownership so callers cannot abuse other requests
      if (requestId) {
        const { data: reqRow, error: reqErr } = await adminClient
          .from("blood_requests")
          .select("id, user_id, blood_group, units_needed, urgency, patient_name")
          .eq("id", requestId)
          .maybeSingle();

        if (reqErr || !reqRow) {
          return jsonResponse({ ok: false, error: "Blood request not found." }, 404);
        }

        if (reqRow.user_id !== user.id) {
          return jsonResponse(
            { ok: false, error: "Only the request owner can send alerts for this request." },
            403,
          );
        }

        recipientBloodGroup = recipientBloodGroup || reqRow.blood_group;
        if (!payload.title) {
          title = `Urgent ${reqRow.blood_group} Blood Needed!`;
        }
        if (!payload.body) {
          body = `${reqRow.units_needed} ${reqRow.units_needed === 1 ? "unit" : "units"} needed for ${reqRow.patient_name || "a patient"} (${String(reqRow.urgency).toUpperCase()}). Tap to view location & respond.`;
        }
      }

      if (mode === "compatible") {
        const allowedGroups = BLOOD_COMPATIBILITY[recipientBloodGroup] || [recipientBloodGroup];
        const { data: donors, error: donorsErr } = await adminClient
          .from("donors")
          .select("id, user_id, blood_group")
          .eq("is_available", true)
          .in("blood_group", allowedGroups.filter(Boolean));

        if (donorsErr) {
          return jsonResponse({ ok: false, error: donorsErr.message }, 500);
        }

        const candidateDonors = (donors || []).filter(
          (d) => Boolean(d.user_id) && d.user_id !== user.id,
        );

        // Exclude donors who donated within the last 90 days (cooldown period)
        const cooldownCutoffMs = Date.now() - 90 * 24 * 60 * 60 * 1000;
        const donorIds = candidateDonors.map((d) => d.id as string).filter(Boolean);
        const recentlyDonatedIds = new Set<string>();

        if (donorIds.length > 0) {
          const { data: recentDonations } = await adminClient
            .from("donations")
            .select("donor_id, donated_at")
            .in("donor_id", donorIds)
            .gte("donated_at", new Date(cooldownCutoffMs).toISOString());

          (recentDonations || []).forEach((row) => {
            if (row.donor_id) recentlyDonatedIds.add(row.donor_id as string);
          });
        }

        const eligibleDonors = candidateDonors.filter(
          (d) => !recentlyDonatedIds.has(d.id as string),
        );
        skippedIneligible = candidateDonors.length - eligibleDonors.length;

        targetUserIds = Array.from(new Set(eligibleDonors.map((d) => d.user_id as string)));
      } else {
        targetUserIds = Array.from(
          new Set((payload.donorUserIds || []).filter((id) => Boolean(id))),
        );
      }
    }

    if (targetUserIds.length === 0) {
      return jsonResponse({
        ok: true,
        sent: 0,
        failed: 0,
        totalTokens: 0,
        matchedUsers: 0,
        skippedIneligible,
        skippedNoToken: 0,
        pruned: 0,
      });
    }

    const { data: tokenRows, error: tokenErr } = await adminClient
      .from("fcm_tokens")
      .select("id, user_id, token")
      .in("user_id", targetUserIds);

    if (tokenErr) {
      return jsonResponse({ ok: false, error: tokenErr.message }, 500);
    }

    const rows = tokenRows || [];
    const usersWithTokens = new Set(rows.map((r) => r.user_id as string));
    const skippedNoToken = targetUserIds.filter((uid) => !usersWithTokens.has(uid)).length;

    if (rows.length === 0) {
      return jsonResponse({
        ok: true,
        sent: 0,
        failed: 0,
        totalTokens: 0,
        matchedUsers: targetUserIds.length,
        skippedIneligible,
        skippedNoToken,
        pruned: 0,
      });
    }

    const sa = parseServiceAccount(rawServiceAccount);
    const accessToken = await getGoogleAccessToken(sa);
    const fcmEndpoint = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;

    let sent = 0;
    let failed = 0;
    const staleTokenIds: string[] = [];

    await Promise.all(
      rows.map(async (row) => {
        const messageBody = {
          message: {
            token: row.token,
            notification: {
              title,
              body,
            },
            data: {
              requestId,
              url: targetUrl,
              bloodGroup: recipientBloodGroup,
              urgency,
              title,
              body,
            },
            webpush: {
              headers: {
                Urgency: urgency === "critical" || urgency === "high" ? "high" : "normal",
              },
              notification: {
                title,
                body,
                requireInteraction: urgency === "critical",
                tag: requestId ? `blood-req-${requestId}` : "bloodmap-alert",
              },
              fcm_options: {
                link: targetUrl,
              },
            },
            android: {
              priority: "HIGH",
              notification: {
                sound: "default",
                channel_id: "blood_requests",
              },
            },
          },
        };

        try {
          const res = await fetch(fcmEndpoint, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(messageBody),
          });

          if (res.ok) {
            sent++;
          } else {
            failed++;
            const errText = await res.text();
            if (
              res.status === 404 ||
              res.status === 410 ||
              /UNREGISTERED|NOT_FOUND/i.test(errText)
            ) {
              staleTokenIds.push(row.id as string);
            }
            console.warn("[FCM] Send failed:", res.status, errText);
          }
        } catch (err) {
          failed++;
          console.warn("[FCM] Network error:", err);
        }
      }),
    );

    if (staleTokenIds.length > 0) {
      await adminClient.from("fcm_tokens").delete().in("id", staleTokenIds);
    }

    return jsonResponse({
      ok: true,
      sent,
      failed,
      totalTokens: rows.length,
      matchedUsers: targetUserIds.length,
      skippedIneligible,
      skippedNoToken,
      pruned: staleTokenIds.length,
    });
  } catch (err) {
    console.error("[send-donor-notification] Error:", err);
    return jsonResponse(
      { ok: false, error: err instanceof Error ? err.message : "Internal server error" },
      500,
    );
  }
});
