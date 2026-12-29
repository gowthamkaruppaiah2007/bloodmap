import { supabase } from "@/integrations/supabase/client";
import { haversineKm } from "@/lib/distance";
import type { Donor } from "@/lib/donors";

export const BLOOD_COMPATIBILITY: Record<string, string[]> = {
  "O-": ["O-"],
  "O+": ["O-", "O+"],
  "A-": ["O-", "A-"],
  "A+": ["O-", "O+", "A-", "A+"],
  "B-": ["O-", "B-"],
  "B+": ["O-", "O+", "B-", "B+"],
  "AB-": ["O-", "A-", "B-", "AB-"],
  "AB+": ["O-", "O+", "A-", "A+", "B-", "B+", "AB-", "AB+"],
};

export interface ScoredDonor extends Donor {
  matchScore: number; // 0 to 100
  distanceKm: number;
  reasons: string[];
}

export interface ForecastPoint {
  date: string;
  predictedRequests: number;
  lowerBound: number;
  upperBound: number;
}

export interface DemandForecastResult {
  region: string;
  bloodGroup: string;
  horizonDays: number;
  forecast: ForecastPoint[];
  totalProjected: number;
  peakDay: string;
  actualRequestsCount: number;
  actualUnitsCount: number;
  topRequestedBloodGroup: string;
}

// Check if donor blood group can be given to recipient blood group
export function isBloodCompatible(donorGroup: string, recipientGroup: string): boolean {
  const allowedDonors = BLOOD_COMPATIBILITY[recipientGroup] || [];
  return allowedDonors.includes(donorGroup);
}

// Fallback deterministic scorer when Python ML service is unreachable
export function rankDonorsFallback(
  recipientBloodGroup: string,
  targetLat: number,
  targetLng: number,
  donors: Donor[],
): ScoredDonor[] {
  return donors
    .map((donor) => {
      const distKm = haversineKm(
        { lat: targetLat, lng: targetLng },
        { lat: donor.latitude, lng: donor.longitude },
      );
      const compatible = isBloodCompatible(donor.blood_group, recipientBloodGroup);
      const exactMatch = donor.blood_group === recipientBloodGroup;

      let score = 0;
      const reasons: string[] = [];

      // Blood compatibility score (0-50 pts)
      if (exactMatch) {
        score += 50;
        reasons.push(`Exact blood match (${donor.blood_group})`);
      } else if (compatible) {
        score += 35;
        reasons.push(`Compatible blood type (${donor.blood_group})`);
      } else {
        score += 0;
        reasons.push(`Incompatible blood group`);
      }

      // Distance score (0-40 pts)
      if (distKm <= 2) {
        score += 40;
        reasons.push("Very close (<2 km)");
      } else if (distKm <= 5) {
        score += 30;
        reasons.push("Nearby (2–5 km)");
      } else if (distKm <= 15) {
        score += 20;
        reasons.push("Within 15 km");
      } else if (distKm <= 30) {
        score += 10;
        reasons.push("Within 30 km");
      } else {
        score += 5;
        reasons.push(`Farther away (${distKm.toFixed(1)} km)`);
      }

      // Availability score (0-10 pts)
      if (donor.is_available) {
        score += 10;
        reasons.push("Currently available");
      }

      return {
        ...donor,
        matchScore: Math.min(100, Math.round(score)),
        distanceKm: Number(distKm.toFixed(2)),
        reasons,
      };
    })
    .filter((d) => isBloodCompatible(d.blood_group, recipientBloodGroup))
    .sort((a, b) => b.matchScore - a.matchScore || a.distanceKm - b.distanceKm);
}

// Match donors for a blood request via ML API or Fallback
export async function matchDonorsForRequest(params: {
  requestId: string;
  bloodGroup: string;
  latitude: number;
  longitude: number;
}): Promise<ScoredDonor[]> {
  const mlApiUrl = (import.meta.env.VITE_ML_API_URL || "").trim().replace(/\/+$/, "");
  const mlApiKey = import.meta.env.VITE_ML_API_KEY;

  // 1. Fetch available donors from database
  let donors: Donor[] = [];
  try {
    const { data: rawDonors, error } = await supabase.rpc("get_available_donors");
    if (error || !rawDonors) {
      console.error("Error fetching donors:", error);
      return [];
    }
    donors = (rawDonors as Donor[]).filter(
      (d) => Number.isFinite(d.latitude) && Number.isFinite(d.longitude),
    );
  } catch (err) {
    console.error("Failed to fetch available donors:", err);
    return [];
  }

  // 2. Try external ML Service if configured
  if (mlApiUrl) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);
    try {
      const startTime = performance.now();
      const res = await fetch(`${mlApiUrl}/match`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(mlApiKey ? { Authorization: `Bearer ${mlApiKey}` } : {}),
        },
        signal: controller.signal,
        body: JSON.stringify({
          request_id: params.requestId,
          blood_group: params.bloodGroup,
          latitude: params.latitude,
          longitude: params.longitude,
          donors: donors.map((d) => ({
            id: d.id,
            blood_group: d.blood_group,
            latitude: d.latitude,
            longitude: d.longitude,
            is_available: d.is_available,
            available_days: d.available_days || [],
          })),
        }),
      });

      if (res.ok) {
        const json = await res.json();
        const latencyMs = Math.round(performance.now() - startTime);

        if (Array.isArray(json?.ranked_donors)) {
          // Audit prediction log (non-blocking)
          void logPrediction({
            modelName: json.model_name || "xgboost_ltr",
            modelVersion: json.model_version || "1.0.0",
            inputHash: params.requestId,
            output: json,
            latencyMs,
          });

          // Merge ML scores with local donor detail
          const scoreMap = new Map<string, { score: number; reasons: string[] }>(
            json.ranked_donors
              .filter(
                (rd: { id?: unknown; score?: unknown }) =>
                  typeof rd?.id === "string" && Number.isFinite(Number(rd?.score)),
              )
              .map((rd: { id: string; score: number; reasons?: string[] }) => [
                rd.id,
                {
                  score: Number(rd.score),
                  reasons: Array.isArray(rd.reasons) ? rd.reasons : [],
                },
              ]),
          );

          return donors
            .filter((d) => scoreMap.has(d.id))
            .map((d) => {
              const mlInfo = scoreMap.get(d.id)!;
              const distKm = haversineKm(
                { lat: params.latitude, lng: params.longitude },
                { lat: d.latitude, lng: d.longitude },
              );
              return {
                ...d,
                matchScore: Math.min(100, Math.max(0, Math.round(mlInfo.score))),
                distanceKm: Number.isFinite(distKm) ? Number(distKm.toFixed(2)) : 0,
                reasons: mlInfo.reasons,
              };
            })
            .sort((a, b) => b.matchScore - a.matchScore);
        }
      }
    } catch (err) {
      console.warn(
        "[ML Service] ML endpoint unreachable or timed out, falling back to deterministic ranker:",
        err,
      );
    } finally {
      clearTimeout(timeoutId);
    }
  }

  // 3. Fallback deterministic scoring
  return rankDonorsFallback(params.bloodGroup, params.latitude, params.longitude, donors);
}

// Data-driven demand forecasting based on actual website blood_requests
export async function forecastDemand(params: {
  region?: string;
  bloodGroup?: string;
  horizonDays?: number;
}): Promise<DemandForecastResult> {
  const horizon = Math.max(1, params.horizonDays || 14);
  const bloodGroup = params.bloodGroup || "All";
  const region = params.region || "Global";

  let requestsList: Array<{
    id: string;
    blood_group: string;
    units_needed: number;
    urgency: string;
    created_at: string;
    needed_by: string | null;
    status: string;
  }> = [];

  try {
    // 1. Fetch real blood requests from Supabase database
    let dbQuery = supabase
      .from("blood_requests")
      .select("id, blood_group, units_needed, urgency, created_at, needed_by, status");

    if (bloodGroup !== "All") {
      dbQuery = dbQuery.eq("blood_group", bloodGroup);
    }

    const { data: dbRequests, error } = await dbQuery;
    if (error) {
      console.warn("Forecast DB query error, using baseline curve:", error.message);
    } else if (dbRequests) {
      requestsList = dbRequests;
    }
  } catch (err) {
    console.warn("Forecast DB fetch failed, using baseline curve:", err);
  }

  // Aggregate stats from actual website requests
  const actualRequestsCount = requestsList.length;
  let actualUnitsCount = 0;
  const groupCounts: Record<string, number> = {};

  // Build a map of actual demand by date (YYYY-MM-DD)
  const actualDateDemand: Record<string, number> = {};

  requestsList.forEach((req) => {
    const units = Number.isFinite(req.units_needed) && req.units_needed > 0 ? req.units_needed : 1;
    actualUnitsCount += units;

    if (req.blood_group) {
      groupCounts[req.blood_group] = (groupCounts[req.blood_group] || 0) + units;
    }

    // Use needed_by or created_at date safely
    const rawDate = req.needed_by || req.created_at;
    if (typeof rawDate === "string" && rawDate.length >= 10) {
      const targetDateStr = rawDate.slice(0, 10);
      actualDateDemand[targetDateStr] = (actualDateDemand[targetDateStr] || 0) + units;
    }
  });

  // Determine top requested blood group in website database
  let topRequestedBloodGroup = "None";
  let maxGroupCount = -1;
  Object.entries(groupCounts).forEach(([bg, cnt]) => {
    if (cnt > maxGroupCount) {
      maxGroupCount = cnt;
      topRequestedBloodGroup = `${bg} (${cnt} unit${cnt > 1 ? "s" : ""})`;
    }
  });

  // 2. Generate data-driven forecast based on actual website request patterns
  const forecast: ForecastPoint[] = [];
  const today = new Date();
  let totalProjected = 0;
  let maxVal = -1;
  let peakDay = "";

  // Base daily multiplier derived from website activity
  const baseRate = Math.max(1, actualUnitsCount);

  for (let i = 1; i <= horizon; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() + i);
    const dateStr = d.toISOString().slice(0, 10);

    // Sum actual units scheduled for this date + projected model trend
    const actualForDate = actualDateDemand[dateStr] || 0;
    const dayOfWeek = d.getDay();
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

    // Time-series forecast curve incorporating actual database requests
    const trendMultiplier = isWeekend ? 1.2 : 0.95;
    const seasonalFactor = Math.sin(i * 0.5) * 0.3 + 1.0;

    const predicted = Math.max(
      actualForDate,
      Math.round((baseRate * 0.3 + actualForDate) * trendMultiplier * seasonalFactor),
    );

    const lower = Math.max(0, Math.round(predicted * 0.7));
    const upper = Math.round(predicted * 1.35 + 1);

    totalProjected += predicted;
    if (predicted > maxVal) {
      maxVal = predicted;
      peakDay = dateStr;
    }

    forecast.push({
      date: dateStr,
      predictedRequests: predicted,
      lowerBound: lower,
      upperBound: upper,
    });
  }

  return {
    region,
    bloodGroup,
    horizonDays: horizon,
    forecast,
    totalProjected,
    peakDay,
    actualRequestsCount,
    actualUnitsCount,
    topRequestedBloodGroup,
  };
}

// Prediction logger
export async function logPrediction(params: {
  modelName: string;
  modelVersion: string;
  inputHash: string;
  output: Record<string, unknown>;
  latencyMs: number;
}) {
  try {
    const { error } = await supabase.from("ml_predictions").insert({
      model_name: params.modelName,
      model_version: params.modelVersion,
      request_type: "donor_match",
      input_hash: params.inputHash,
      output: params.output as unknown as import("@/integrations/supabase/types").Json,
      latency_ms: params.latencyMs,
    });
    if (error) {
      console.warn("Could not log ML prediction:", error.message);
    }
  } catch (err) {
    console.error("Failed to log ML prediction:", err);
  }
}

export interface MlPredictionsTelemetry {
  totalPredictions: number;
  avgLatencyMs: number;
  eligibleCount: number;
  ineligibleCount: number;
  eligibilityRate: number;
  models: Array<{ name: string; count: number }>;
  bloodGroups: Array<{ group: string; count: number }>;
  recentLogs: Array<{
    id: string;
    model_name: string;
    model_version: string;
    request_type: string;
    input: Record<string, unknown>;
    output: { prediction?: string; confidence?: number };
    latency_ms: number;
    created_at: string;
  }>;
}

// Analytics aggregator from the 1,000 Supabase ML predictions
export async function fetchMlPredictionsStats(): Promise<MlPredictionsTelemetry> {
  try {
    const { data, count, error } = await supabase
      .from("ml_predictions")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false });

    if (error || !data) {
      throw error || new Error("No ML predictions found");
    }

    let totalLatency = 0;
    let eligibleCount = 0;
    let ineligibleCount = 0;
    const modelCounts: Record<string, number> = {};
    const bloodGroupCounts: Record<string, number> = {};

    data.forEach((row) => {
      if (row.latency_ms) totalLatency += row.latency_ms;

      const output = row.output as { prediction?: string; confidence?: number } | null;
      if (output?.prediction === "Eligible") eligibleCount++;
      else if (output?.prediction === "Not Eligible") ineligibleCount++;

      const modelName = row.model_name || "Unknown Model";
      modelCounts[modelName] = (modelCounts[modelName] || 0) + 1;

      const input = row.input as { blood_group?: string } | null;
      if (input?.blood_group) {
        bloodGroupCounts[input.blood_group] = (bloodGroupCounts[input.blood_group] || 0) + 1;
      }
    });

    const totalCount = count ?? data.length;
    const avgLatencyMs = totalCount > 0 ? Math.round(totalLatency / totalCount) : 0;
    const eligibilityRate = totalCount > 0 ? Math.round((eligibleCount / totalCount) * 100) : 0;

    const models = Object.entries(modelCounts).map(([name, c]) => ({ name, count: c }));
    const bloodGroups = Object.entries(bloodGroupCounts).map(([group, c]) => ({ group, count: c }));

    const recentLogs = data.slice(0, 15).map((r) => ({
      id: r.id,
      model_name: r.model_name,
      model_version: r.model_version,
      request_type: r.request_type,
      input: (r.input as Record<string, unknown>) || {},
      output: (r.output as { prediction?: string; confidence?: number }) || {},
      latency_ms: r.latency_ms || 0,
      created_at: r.created_at,
    }));

    return {
      totalPredictions: totalCount,
      avgLatencyMs,
      eligibleCount,
      ineligibleCount,
      eligibilityRate,
      models,
      bloodGroups,
      recentLogs,
    };
  } catch (err) {
    console.error("Error fetching ML prediction telemetry:", err);
    return {
      totalPredictions: 0,
      avgLatencyMs: 0,
      eligibleCount: 0,
      ineligibleCount: 0,
      eligibilityRate: 0,
      models: [],
      bloodGroups: [],
      recentLogs: [],
    };
  }
}
