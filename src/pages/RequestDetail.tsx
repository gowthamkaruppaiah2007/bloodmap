import { useState, useEffect, useRef, lazy, Suspense } from "react";
import { useParams, Link } from "react-router-dom";
import {
  ArrowLeft,
  Droplet,
  MapPin,
  Clock,
  CheckCircle2,
  MessageCircle,
  Loader2,
  AlertCircle,
  Sparkles,
  ShieldCheck,
  XCircle,
  Heart,
  RotateCcw,
  Navigation,
  Phone,
  ExternalLink,
  X,
  BellRing,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { matchDonorsForRequest, isBloodCompatible, type ScoredDonor } from "@/lib/ml.functions";
import { buildWhatsAppUrl, formatDistance, haversineKm } from "@/lib/distance";
import {
  getCurrentCoordinates,
  playMatchSuccessSound,
  playScanPulseSound,
  playVibrationSound,
  triggerMatchSuccessVibration,
  triggerVibration,
} from "@/lib/device";
import { isRequestExpired } from "@/lib/requests";
import { sendDonorPushNotification } from "@/lib/fcm";
import type { Donor } from "@/lib/donors";
import type { BloodRequest } from "./BloodRequests";
import Navbar from "@/components/Navbar";

const MapView = lazy(() => import("@/components/MapView"));

interface RequesterContact {
  name: string;
  phone: string | null;
  address: string | null;
}

const SCAN_STEPS = [
  "Checking ABO/Rh compatibility matrix…",
  "Scanning nearby available donors…",
  "Calculating distance & response scores…",
  "Ranking top matches with BloodMap AI…",
];

export default function RequestDetail() {
  const { id } = useParams<{ id: string }>();
  const [request, setRequest] = useState<BloodRequest | null>(null);
  const [rankedDonors, setRankedDonors] = useState<ScoredDonor[]>([]);
  const [donorProfile, setDonorProfile] = useState<Donor | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [requesterContact, setRequesterContact] = useState<RequesterContact | null>(null);
  const [userCenter, setUserCenter] = useState<{ lat: number; lng: number } | null>(null);
  const [locatingUser, setLocatingUser] = useState(false);
  const [route, setRoute] = useState<Array<[number, number]> | null>(null);
  const [routeInfo, setRouteInfo] = useState<{ km: number; min: number } | null>(null);
  const [routing, setRouting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [expired, setExpired] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [matchingLoading, setMatchingLoading] = useState(false);
  const [scanStep, setScanStep] = useState(0);
  const [scanProgress, setScanProgress] = useState(0);
  const [revealKey, setRevealKey] = useState(0);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [invitingId, setInvitingId] = useState<string | null>(null);
  const [invitedIds, setInvitedIds] = useState<Set<string>>(new Set());
  const [notifyingId, setNotifyingId] = useState<string | null>(null);
  const [notifiedIds, setNotifiedIds] = useState<Set<string>>(new Set());
  const [notifyingAll, setNotifyingAll] = useState(false);
  const mountedRef = useRef(true);
  const scanIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const buzzTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (scanIntervalRef.current) {
        clearInterval(scanIntervalRef.current);
        scanIntervalRef.current = null;
      }
      if (buzzTimeoutRef.current) {
        clearTimeout(buzzTimeoutRef.current);
        buzzTimeoutRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    document.title = "Blood Request Details · BloodMap AI";
    setHasSearched(false);
    setRankedDonors([]);
    setMatchError(null);
    setRoute(null);
    setRouteInfo(null);
    setRequesterContact(null);
    if (!id) {
      setLoading(false);
      return;
    }
    loadData(id);
  }, [id]);

  async function refreshUserLocation() {
    setLocatingUser(true);
    try {
      const coords = await getCurrentCoordinates();
      if (mountedRef.current) {
        setUserCenter(coords);
        toast.success("Your live location updated!");
      }
      return coords;
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Could not access your GPS location.");
      return null;
    } finally {
      if (mountedRef.current) setLocatingUser(false);
    }
  }

  async function loadData(requestId: string) {
    setLoading(true);
    setExpired(false);
    try {
      const { data: u } = await supabase.auth.getUser();
      const uid = u.user?.id ?? null;
      setCurrentUserId(uid);

      if (u.user) {
        const { data: dData } = await supabase
          .from("donors")
          .select("*")
          .eq("user_id", u.user.id)
          .maybeSingle();
        if (dData) setDonorProfile(dData as Donor);
      }

      let activeReq: BloodRequest | null = null;
      let contact: RequesterContact | null = null;

      // 1. Try RPC with safe requester contact details (migration 20261229160000)
      try {
        const { data: detailRpc, error: detailErr } = await supabase.rpc(
          "get_blood_request_detail" as never,
          { _request_id: requestId } as never,
        );
        const row = (Array.isArray(detailRpc) ? detailRpc[0] : detailRpc) as
          | (Partial<BloodRequest> & {
              requester_name?: string | null;
              requester_phone?: string | null;
              requester_address?: string | null;
            })
          | null;

        if (!detailErr && row?.id) {
          activeReq = {
            id: row.id,
            user_id: row.user_id || "",
            patient_name: row.patient_name || "Emergency Patient",
            blood_group: row.blood_group || "O+",
            units_needed: row.units_needed || 1,
            urgency: (row.urgency as BloodRequest["urgency"]) || "normal",
            status: (row.status as BloodRequest["status"]) || "open",
            latitude: Number.isFinite(row.latitude) ? (row.latitude as number) : 0,
            longitude: Number.isFinite(row.longitude) ? (row.longitude as number) : 0,
            needed_by: row.needed_by || null,
            reason: row.reason || null,
            notes: row.notes || null,
            created_at: row.created_at || new Date().toISOString(),
          };
          contact = {
            name: row.requester_name || row.patient_name || "Blood Requester",
            phone: row.requester_phone || null,
            address: row.requester_address || null,
          };
        }
      } catch {
        // RPC may not be deployed yet; fall back cleanly below
      }

      // 2. Direct table fetch fallback
      if (!activeReq) {
        const { data: reqData, error } = await supabase
          .from("blood_requests")
          .select("*")
          .eq("id", requestId)
          .maybeSingle();

        if (!error && reqData) {
          activeReq = reqData as BloodRequest;
        }
      }

      // 3. Fallback fetch via open requests RPC
      if (!activeReq) {
        const { data: rpcData } = await supabase.rpc("get_open_blood_requests");
        const found = ((rpcData as Partial<BloodRequest>[] | null) || []).find(
          (r) => r.id === requestId,
        );

        if (!found) {
          toast.error("Request not found");
          setRequest(null);
          return;
        }

        activeReq = {
          id: found.id!,
          user_id: found.user_id || "",
          patient_name: found.patient_name || "Emergency Patient",
          blood_group: found.blood_group || "O+",
          units_needed: found.units_needed || 1,
          urgency: (found.urgency as BloodRequest["urgency"]) || "normal",
          status: (found.status as BloodRequest["status"]) || "open",
          latitude: Number.isFinite(found.latitude) ? (found.latitude as number) : 0,
          longitude: Number.isFinite(found.longitude) ? (found.longitude as number) : 0,
          needed_by: found.needed_by || null,
          reason: found.reason || null,
          notes: found.notes || null,
          created_at: found.created_at || new Date().toISOString(),
        };
      }

      // Try fetching requester profile info if RPC didn't provide it
      if (!contact && activeReq.user_id) {
        try {
          const { data: prof } = await supabase
            .from("profiles")
            .select("full_name, phone, address")
            .eq("id", activeReq.user_id)
            .maybeSingle();
          if (prof) {
            contact = {
              name: prof.full_name || activeReq.patient_name || "Blood Requester",
              phone: prof.phone?.trim() || null,
              address: prof.address || null,
            };
          }
        } catch {
          // ignore RLS error if profile isn't readable
        }
      }

      // Hide request if its needed_by date has already passed
      if (isRequestExpired(activeReq.needed_by, activeReq.status)) {
        setExpired(true);
        setRequest(null);
        return;
      }

      setExpired(false);
      setRequest(activeReq);
      setRequesterContact(
        contact || {
          name: activeReq.patient_name || "Blood Requester",
          phone: null,
          address: null,
        },
      );

      // Load current user's GPS for live map & navigation on others' requests
      if (!uid || activeReq.user_id !== uid) {
        getCurrentCoordinates()
          .then((coords) => {
            if (mountedRef.current) setUserCenter(coords);
          })
          .catch(() => {
            // user can tap "Update My GPS" manually
          });
      }

      // 4. Fetch past invites/responses for this request
      try {
        const { data: respData } = await supabase
          .from("request_responses")
          .select("donor_id")
          .eq("request_id", requestId);

        if (respData) {
          setInvitedIds(new Set(respData.map((r) => r.donor_id)));
        }
      } catch {
        // ignore if responses are restricted by RLS
      }

      setLoading(false);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to load blood request.");
    } finally {
      setLoading(false);
    }
  }

  async function showDirectionsToRequest() {
    if (!request) return;
    if (route) {
      setRoute(null);
      setRouteInfo(null);
      return;
    }
    if (!Number.isFinite(request.latitude) || !Number.isFinite(request.longitude)) {
      toast.error("Request location coordinates are unavailable.");
      return;
    }

    let origin = userCenter;
    if (!origin) {
      origin = await refreshUserLocation();
      if (!origin) return;
    }

    setRouting(true);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${request.longitude},${request.latitude}?overview=full&geometries=geojson`;
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new Error("Could not calculate driving route.");
      const json = await res.json();
      const r = json?.routes?.[0];
      if (!r || !Array.isArray(r?.geometry?.coordinates)) throw new Error("No route found.");
      const coords: Array<[number, number]> = r.geometry.coordinates.map((c: [number, number]) => [
        c[1],
        c[0],
      ]);
      setRoute(coords);
      setRouteInfo({ km: r.distance / 1000, min: r.duration / 60 });
      void triggerVibration(30);
    } catch (err: unknown) {
      const e = err as Error;
      if (e?.name === "AbortError") {
        toast.error("Route request timed out. Please try again.");
      } else {
        toast.error(e?.message || "Could not fetch directions.");
      }
    } finally {
      clearTimeout(timeoutId);
      if (mountedRef.current) setRouting(false);
    }
  }

  async function runMatching(req: BloodRequest) {
    if (matchingLoading) return;
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    if (buzzTimeoutRef.current) {
      clearTimeout(buzzTimeoutRef.current);
      buzzTimeoutRef.current = null;
    }

    // Immediate tactile vibration + double-buzz sound on tap
    void triggerVibration([60, 40, 100]);
    playVibrationSound(110, 0.16);
    buzzTimeoutRef.current = setTimeout(() => {
      if (mountedRef.current) {
        playVibrationSound(140, 0.15);
      }
    }, 150);

    setHasSearched(true);
    setMatchingLoading(true);
    setMatchError(null);
    setScanStep(0);
    setScanProgress(12);
    setRankedDonors([]);

    const stepDurationMs = 550;
    const minScanDurationMs = 2200;
    let currentStep = 0;

    scanIntervalRef.current = setInterval(() => {
      if (!mountedRef.current) return;
      currentStep = Math.min(SCAN_STEPS.length - 1, currentStep + 1);
      setScanStep(currentStep);
      setScanProgress((prev) => Math.min(92, prev + 22));
      void triggerVibration(25);
      playScanPulseSound();
    }, stepDurationMs);

    try {
      const minDelay = new Promise((resolve) => setTimeout(resolve, minScanDurationMs));
      const [donors] = await Promise.all([
        matchDonorsForRequest({
          requestId: req.id,
          bloodGroup: req.blood_group,
          latitude: req.latitude,
          longitude: req.longitude,
        }),
        minDelay,
      ]);

      if (!mountedRef.current) return;
      setScanProgress(100);
      setRankedDonors(donors);
      setRevealKey((k) => k + 1);
      void triggerMatchSuccessVibration();
      playMatchSuccessSound();
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : "Failed to rank compatible donors.";
      setMatchError(msg);
      toast.error(msg);
    } finally {
      if (scanIntervalRef.current) {
        clearInterval(scanIntervalRef.current);
        scanIntervalRef.current = null;
      }
      if (mountedRef.current) {
        setMatchingLoading(false);
      }
    }
  }

  async function updateStatus(newStatus: "matched" | "fulfilled" | "cancelled") {
    if (!request || statusUpdating) return;
    setStatusUpdating(true);
    try {
      const { error } = await supabase
        .from("blood_requests")
        .update({ status: newStatus })
        .eq("id", request.id);

      if (error) {
        toast.error(error.message);
        return;
      }
      toast.success(`Request marked as ${newStatus}`);
      setRequest((prev) => (prev ? { ...prev, status: newStatus } : null));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to update request status.");
    } finally {
      setStatusUpdating(false);
    }
  }

  async function handleInviteDonor(donor: ScoredDonor) {
    if (!request || invitingId) return;
    const msg = `Hello ${donor.full_name || "Donor"},\n\nI urgently need ${request.blood_group} blood (${request.units_needed} units) for ${request.patient_name || "a patient"}.\nLocation: https://www.google.com/maps?q=${request.latitude},${request.longitude}\n\nCan you please confirm if you are available to donate?`;
    const waUrl = buildWhatsAppUrl(donor.whatsapp_number, msg);
    if (waUrl === "#") {
      toast.error("This donor does not have a valid WhatsApp number.");
      return;
    }

    setInvitingId(donor.id);
    try {
      const { error } = await supabase.from("request_responses").insert({
        request_id: request.id,
        request_user_id: request.user_id,
        donor_id: donor.id,
        donor_user_id: donor.user_id,
        status: "invited",
        responded_at: new Date().toISOString(),
      });

      if (error && !/duplicate/i.test(error.message)) {
        console.warn("Error logging request response:", error.message);
      }

      setInvitedIds((prev) => new Set(prev).add(donor.id));
      toast.success(`Opening WhatsApp to invite ${donor.full_name || "donor"}!`);

      // Open WhatsApp with pre-filled message safely
      window.open(waUrl, "_blank", "noopener,noreferrer");
    } catch (err) {
      console.error("Invite error:", err);
      toast.error("Could not log invite, opening WhatsApp anyway.");
      window.open(waUrl, "_blank", "noopener,noreferrer");
    } finally {
      setInvitingId(null);
    }
  }

  async function handleNotifyDonor(donor: ScoredDonor) {
    if (!request || notifyingId) return;
    setNotifyingId(donor.id);
    try {
      const res = await sendDonorPushNotification({
        mode: "targeted",
        requestId: request.id,
        donorUserIds: [donor.user_id],
        bloodGroup: request.blood_group,
        urgency: request.urgency,
      });

      if (!res.ok) {
        toast.error(res.error || "Failed to send FCM notification.");
        return;
      }

      if (res.sent > 0) {
        setNotifiedIds((prev) => new Set(prev).add(donor.id));
        void triggerMatchSuccessVibration();
        toast.success(`Push notification sent to ${donor.full_name || "donor"}!`);
      } else {
        toast.warning(
          `${donor.full_name || "This donor"} hasn't enabled FCM push alerts yet. Try WhatsApp invite!`,
        );
      }
    } finally {
      setNotifyingId(null);
    }
  }

  async function handleNotifyAllMatched() {
    if (!request || notifyingAll || rankedDonors.length === 0) return;
    setNotifyingAll(true);
    try {
      const userIds = Array.from(
        new Set(rankedDonors.map((d) => d.user_id).filter((id) => Boolean(id))),
      );
      const res = await sendDonorPushNotification({
        mode: "targeted",
        requestId: request.id,
        donorUserIds: userIds,
        bloodGroup: request.blood_group,
        urgency: request.urgency,
      });

      if (!res.ok) {
        toast.error(res.error || "Failed to send FCM notifications.");
        return;
      }

      if (res.sent > 0) {
        setNotifiedIds((prev) => {
          const next = new Set(prev);
          rankedDonors.forEach((d) => next.add(d.id));
          return next;
        });
        void triggerMatchSuccessVibration();
        playMatchSuccessSound();
        toast.success(
          `Sent FCM alert to ${res.sent} ${res.sent === 1 ? "device" : "devices"}${
            res.skippedNoToken > 0 ? ` (${res.skippedNoToken} without push alerts enabled)` : ""
          }.`,
        );
      } else {
        toast.warning(
          "None of the matched donors have enabled FCM push alerts yet. Use WhatsApp invites to reach them.",
        );
      }
    } finally {
      setNotifyingAll(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col bg-[var(--gradient-soft)]">
        <Navbar />
        <div className="flex-1 grid place-items-center">
          <Loader2 className="w-8 h-8 animate-spin text-primary" />
        </div>
      </div>
    );
  }

  if (!request) {
    return (
      <div className="min-h-screen flex flex-col bg-[var(--gradient-soft)]">
        <Navbar />
        <div className="flex-1 grid place-items-center p-6">
          <div className="glass-card rounded-2xl p-8 text-center space-y-4 max-w-sm w-full">
            {expired ? (
              <>
                <Clock className="w-10 h-10 text-amber-500 mx-auto" />
                <p className="text-foreground font-bold text-lg">Request Expired</p>
                <p className="text-muted-foreground text-sm">
                  The needed-by date for this blood request has passed, so it is no longer shown.
                </p>
              </>
            ) : (
              <p className="text-muted-foreground font-medium">Blood request not found.</p>
            )}
            <Button asChild variant="outline">
              <Link to="/requests">
                <ArrowLeft className="w-4 h-4 mr-1" /> Back to requests
              </Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const isOwner = Boolean(currentUserId && request.user_id && request.user_id === currentUserId);
  const isDonorMatch =
    donorProfile &&
    request.status === "open" &&
    !isOwner &&
    isBloodCompatible(donorProfile.blood_group, request.blood_group);

  const donateMsg = `Hello,\n\nI saw your blood request on BloodMap AI for ${request.blood_group} blood (${request.units_needed} units).\nI am ready to help and donate!\n\nPlease share hospital details so we can coordinate.`;
  const requesterPhone = requesterContact?.phone?.trim() || "";
  const requesterWaUrl = requesterPhone ? buildWhatsAppUrl(requesterPhone, donateMsg) : "#";
  const requesterTelHref = requesterPhone ? `tel:${requesterPhone.replace(/[^\d+]/g, "")}` : "#";
  const offerUrl =
    requesterWaUrl !== "#"
      ? requesterWaUrl
      : donorProfile
        ? buildWhatsAppUrl(donorProfile.whatsapp_number, donateMsg)
        : "#";
  const hasCoords = Number.isFinite(request.latitude) && Number.isFinite(request.longitude);
  const distanceKm =
    hasCoords && userCenter
      ? haversineKm(userCenter, { lat: request.latitude, lng: request.longitude })
      : null;
  const osmDirectionsUrl =
    hasCoords && userCenter
      ? `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${userCenter.lat}%2C${userCenter.lng}%3B${request.latitude}%2C${request.longitude}`
      : hasCoords
        ? `https://www.openstreetmap.org/?mlat=${request.latitude}&mlon=${request.longitude}#map=15/${request.latitude}/${request.longitude}`
        : "#";
  const googleMapsDirUrl = hasCoords
    ? `https://www.google.com/maps/dir/?api=1&destination=${request.latitude},${request.longitude}`
    : "#";
  const requestMarker: Donor[] = hasCoords
    ? [
        {
          id: request.id,
          user_id: request.user_id,
          full_name: request.patient_name || requesterContact?.name || "Blood Request",
          blood_group: request.blood_group,
          whatsapp_number: requesterPhone,
          latitude: request.latitude,
          longitude: request.longitude,
          available_days: [request.urgency.toUpperCase()],
          start_time: `${request.units_needed} ${request.units_needed === 1 ? "unit" : "units"}`,
          end_time: request.status.toUpperCase(),
          is_available: true,
          updated_at: request.created_at,
        },
      ]
    : [];
  const neededByDate = request.needed_by ? new Date(request.needed_by) : null;
  const neededByLabel =
    neededByDate && !Number.isNaN(neededByDate.getTime()) ? neededByDate.toLocaleString() : "ASAP";

  return (
    <div className="min-h-screen bg-[var(--gradient-soft)] flex flex-col">
      {/* Shared Responsive Header */}
      <Navbar />

      <main className="max-w-6xl mx-auto px-4 py-6 sm:py-8 space-y-6 sm:space-y-8 flex-1 w-full">
        {/* Back Link */}
        <div>
          <Button asChild variant="ghost" size="sm">
            <Link to="/requests">
              <ArrowLeft className="w-4 h-4 mr-1" /> Back to requests
            </Link>
          </Button>
        </div>

        {/* Compatible Donor Callout Banner */}
        {isDonorMatch && donorProfile && (
          <div className="glass-card rounded-2xl p-5 border-l-4 border-l-emerald-500 bg-emerald-500/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <Heart className="w-5 h-5 fill-white" />
              </div>
              <div>
                <h3 className="font-extrabold text-foreground text-base">
                  You are a Compatible Donor Match!
                </h3>
                <p className="text-xs text-muted-foreground">
                  Your blood group ({donorProfile.blood_group}) can be donated for this request (
                  {request.blood_group}).
                </p>
              </div>
            </div>
            {offerUrl !== "#" && (
              <Button
                asChild
                className="bg-emerald-600 hover:bg-emerald-700 text-white shadow-glow shrink-0 w-full sm:w-auto font-bold"
              >
                <a href={offerUrl} target="_blank" rel="noreferrer">
                  <MessageCircle className="w-4 h-4 mr-2" /> Offer Donation Now
                </a>
              </Button>
            )}
          </div>
        )}

        {/* Request Overview Card */}
        <section className="glass-card rounded-3xl p-5 sm:p-8 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-6">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl gradient-hero flex items-center justify-center text-primary-foreground text-2xl sm:text-3xl font-extrabold shadow-glow shrink-0">
                {request.blood_group}
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl sm:text-3xl font-bold">
                    {request.patient_name || "Emergency Patient"}
                  </h1>
                  <span className="px-3 py-0.5 rounded-full text-xs font-semibold uppercase tracking-wider bg-red-500/15 text-red-600 border border-red-500/20">
                    {request.urgency} Urgency
                  </span>
                </div>
                <div className="text-xs sm:text-sm text-muted-foreground mt-1 flex flex-wrap items-center gap-2 sm:gap-3">
                  <span>
                    {request.units_needed} {request.units_needed === 1 ? "unit" : "units"} needed
                  </span>
                  <span>•</span>
                  <span>Created {new Date(request.created_at).toLocaleDateString()}</span>
                </div>
              </div>
            </div>

            {/* Status action buttons — visible ONLY to the request owner */}
            {isOwner && (
              <div className="flex flex-wrap items-center gap-2">
                {request.status === "open" && (
                  <Button
                    disabled={statusUpdating}
                    onClick={() => updateStatus("matched")}
                    variant="outline"
                    size="sm"
                  >
                    <CheckCircle2 className="w-4 h-4 mr-1 text-blue-600" /> Mark Matched
                  </Button>
                )}
                {request.status !== "fulfilled" && (
                  <Button
                    disabled={statusUpdating}
                    onClick={() => updateStatus("fulfilled")}
                    className="shadow-glow"
                    size="sm"
                  >
                    <ShieldCheck className="w-4 h-4 mr-1" /> Mark Fulfilled
                  </Button>
                )}
                {request.status !== "cancelled" && (
                  <Button
                    disabled={statusUpdating}
                    onClick={() => updateStatus("cancelled")}
                    variant="ghost"
                    size="sm"
                    className="text-destructive"
                  >
                    <XCircle className="w-4 h-4 mr-1" /> Cancel
                  </Button>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
            <div className="rounded-xl bg-muted/40 p-4">
              <div className="text-xs text-muted-foreground uppercase font-semibold">Location</div>
              <div className="font-medium mt-1 flex items-center gap-1">
                <MapPin className="w-4 h-4 text-primary shrink-0" />
                {hasCoords
                  ? `${request.latitude.toFixed(4)}, ${request.longitude.toFixed(4)}`
                  : "Unavailable"}
              </div>
            </div>

            <div className="rounded-xl bg-muted/40 p-4">
              <div className="text-xs text-muted-foreground uppercase font-semibold">Needed By</div>
              <div className="font-medium mt-1 flex items-center gap-1">
                <Clock className="w-4 h-4 text-primary shrink-0" />
                {neededByLabel}
              </div>
            </div>

            <div className="rounded-xl bg-muted/40 p-4">
              <div className="text-xs text-muted-foreground uppercase font-semibold">Status</div>
              <div className="font-medium mt-1 uppercase text-primary font-bold">
                {request.status}
              </div>
            </div>
          </div>

          {request.reason && (
            <div className="rounded-xl bg-primary/5 border border-primary/15 p-4 text-sm">
              <span className="font-semibold text-primary">Notes: </span>
              {request.reason}
            </div>
          )}
        </section>

        {/* Others' Request: Contact Requester + Live OpenStreetMap & Directions */}
        {!isOwner && (
          <div className="grid lg:grid-cols-[1fr_1.4fr] gap-6">
            {/* Contact Requester Card */}
            <section className="glass-card rounded-3xl p-5 sm:p-6 border border-border shadow-lg flex flex-col justify-between space-y-5">
              <div className="space-y-4">
                <div className="flex items-center gap-3 border-b border-border pb-3">
                  <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 text-emerald-600 flex items-center justify-center shrink-0">
                    <Phone className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-lg font-bold">Contact Requester</h2>
                    <p className="text-xs text-muted-foreground">
                      Reach out directly to coordinate donation
                    </p>
                  </div>
                </div>

                <div className="space-y-3 text-sm">
                  <div className="rounded-xl bg-muted/40 p-3.5">
                    <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
                      Requester / Patient
                    </div>
                    <div className="font-bold text-base mt-0.5">
                      {requesterContact?.name || request.patient_name || "Blood Requester"}
                    </div>
                  </div>

                  {requesterPhone ? (
                    <div className="rounded-xl bg-muted/40 p-3.5">
                      <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
                        Phone / WhatsApp
                      </div>
                      <div className="font-bold text-base mt-0.5 text-primary">
                        {requesterPhone}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl bg-amber-500/10 border border-amber-500/20 p-3.5 text-xs text-amber-800 dark:text-amber-200">
                      Direct requester phone is not available yet. Run the latest Supabase migration
                      to enable direct contact details.
                    </div>
                  )}

                  {requesterContact?.address && (
                    <div className="rounded-xl bg-muted/40 p-3.5">
                      <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
                        Address
                      </div>
                      <div className="font-medium text-sm mt-0.5 break-words">
                        {requesterContact.address}
                      </div>
                    </div>
                  )}

                  {distanceKm != null && Number.isFinite(distanceKm) && (
                    <div className="rounded-xl bg-primary/5 border border-primary/15 p-3.5 flex items-center justify-between">
                      <span className="text-xs font-semibold text-muted-foreground uppercase">
                        Distance from you
                      </span>
                      <span className="text-base font-extrabold text-primary">
                        {formatDistance(distanceKm)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-2.5 pt-2">
                {requesterWaUrl !== "#" && (
                  <Button
                    asChild
                    size="lg"
                    className="w-full bg-emerald-600 hover:bg-emerald-700 text-white shadow-glow font-bold rounded-xl"
                  >
                    <a href={requesterWaUrl} target="_blank" rel="noreferrer">
                      <MessageCircle className="w-5 h-5 mr-2" /> Message on WhatsApp
                    </a>
                  </Button>
                )}

                {requesterTelHref !== "#" && (
                  <Button
                    asChild
                    size="lg"
                    variant="outline"
                    className="w-full font-bold rounded-xl border-primary/30 text-primary hover:bg-primary/5"
                  >
                    <a href={requesterTelHref}>
                      <Phone className="w-5 h-5 mr-2" /> Call Requester Now
                    </a>
                  </Button>
                )}
              </div>
            </section>

            {/* Live OpenStreetMap & Directions Card */}
            <section className="glass-card rounded-3xl p-4 sm:p-5 border border-border shadow-lg space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MapPin className="w-5 h-5 text-primary shrink-0" />
                  <h2 className="text-lg font-bold">Live Location & Directions</h2>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={refreshUserLocation}
                  disabled={locatingUser}
                  className="text-xs h-8"
                >
                  {locatingUser ? (
                    <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                  ) : (
                    <Navigation className="w-3.5 h-3.5 mr-1 text-primary" />
                  )}
                  Update My GPS
                </Button>
              </div>

              <div className="rounded-2xl overflow-hidden h-[320px] sm:h-[380px] relative z-0 isolate border border-border shadow-inner">
                {hasCoords ? (
                  <Suspense
                    fallback={
                      <div className="absolute inset-0 grid place-items-center bg-muted/40">
                        <Loader2 className="w-6 h-6 animate-spin text-primary" />
                      </div>
                    }
                  >
                    <MapView center={userCenter} donors={requestMarker} route={route} />
                  </Suspense>
                ) : (
                  <div className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">
                    Location coordinates are unavailable for this request.
                  </div>
                )}
              </div>

              {routeInfo && (
                <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-4 py-2.5 text-xs sm:text-sm text-center font-semibold text-emerald-800 dark:text-emerald-200">
                  Driving Route:{" "}
                  <span className="font-extrabold">{routeInfo.km.toFixed(1)} km</span> ·{" "}
                  <span className="font-extrabold">{Math.round(routeInfo.min)} min</span> away
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Button
                  type="button"
                  onClick={showDirectionsToRequest}
                  disabled={routing || !hasCoords}
                  variant={route ? "secondary" : "default"}
                  className="font-semibold rounded-xl"
                >
                  {routing ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> Routing…
                    </>
                  ) : route ? (
                    <>
                      <X className="w-4 h-4 mr-1.5" /> Hide Route
                    </>
                  ) : (
                    <>
                      <Navigation className="w-4 h-4 mr-1.5" /> Show Route
                    </>
                  )}
                </Button>

                {osmDirectionsUrl !== "#" && (
                  <Button asChild variant="outline" className="font-semibold rounded-xl">
                    <a href={osmDirectionsUrl} target="_blank" rel="noreferrer">
                      <ExternalLink className="w-4 h-4 mr-1.5" /> OpenStreetMap
                    </a>
                  </Button>
                )}

                {googleMapsDirUrl !== "#" && (
                  <Button asChild variant="outline" className="font-semibold rounded-xl">
                    <a href={googleMapsDirUrl} target="_blank" rel="noreferrer">
                      <MapPin className="w-4 h-4 mr-1.5 text-primary" /> Start Navigation
                    </a>
                  </Button>
                )}
              </div>
            </section>
          </div>
        )}

        {/* AI-Ranked Donor Matches — visible ONLY to the user who created this request */}
        {isOwner && (
          <section className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-6 h-6 text-primary animate-pulse shrink-0" />
                <h2 className="text-xl sm:text-2xl font-bold">AI-Ranked Donor Matches</h2>
              </div>
              {hasSearched && !matchingLoading && !matchError && (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs text-muted-foreground bg-muted px-3 py-1 rounded-full w-fit">
                    {rankedDonors.length} {rankedDonors.length === 1 ? "donor" : "donors"} matched
                  </span>
                  {rankedDonors.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={notifyingAll}
                      onClick={handleNotifyAllMatched}
                      className="h-9 px-4 text-xs sm:text-sm font-bold rounded-full gradient-hero text-white shadow-glow active:scale-95 transition-transform"
                    >
                      {notifyingAll ? (
                        <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                      ) : (
                        <BellRing className="w-4 h-4 mr-1.5" />
                      )}
                      Notify All
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => runMatching(request)}
                    className="h-7 text-xs rounded-full"
                  >
                    <RotateCcw className="w-3.5 h-3.5 mr-1" /> Re-scan
                  </Button>
                </div>
              )}
            </div>

            {!hasSearched ? (
              <div className="glass-card rounded-3xl p-8 sm:p-12 text-center border border-primary/20 space-y-6 relative overflow-hidden">
                <div className="absolute inset-0 bg-gradient-to-b from-primary/5 via-transparent to-primary/5 pointer-events-none" />
                <div className="relative flex flex-col items-center space-y-4">
                  <div className="relative w-20 h-20 flex items-center justify-center">
                    <div className="absolute inset-0 rounded-full bg-primary/15 ai-radar-ring" />
                    <div className="relative w-16 h-16 rounded-2xl gradient-hero flex items-center justify-center text-white shadow-glow">
                      <Sparkles className="w-8 h-8" />
                    </div>
                  </div>
                  <div className="space-y-1.5 max-w-md">
                    <h3 className="text-lg sm:text-xl font-extrabold text-foreground">
                      Find Best Compatible Donors
                    </h3>
                    <p className="text-xs sm:text-sm text-muted-foreground">
                      Tap below to scan nearby registered donors for{" "}
                      <span className="font-bold text-primary">{request.blood_group}</span> blood
                      using AI compatibility and distance ranking.
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="lg"
                    onClick={() => runMatching(request)}
                    className="ai-match-btn gradient-hero text-white font-extrabold text-base px-8 py-6 rounded-2xl hover:scale-105 active:scale-95 transition-transform cursor-pointer"
                  >
                    <Sparkles className="w-5 h-5 mr-2" /> AI Donor Match
                  </Button>
                </div>
              </div>
            ) : matchingLoading ? (
              <div className="glass-card rounded-3xl p-10 sm:p-14 text-center flex flex-col items-center justify-center space-y-6 border border-primary/25 relative overflow-hidden">
                <div className="absolute inset-0 bg-gradient-to-r from-primary/5 via-rose-500/10 to-primary/5 pointer-events-none" />

                {/* Animated pulsing radar scanner */}
                <div className="relative w-28 h-28 flex items-center justify-center">
                  <span className="absolute inset-0 rounded-full border-2 border-primary/50 ai-radar-ring" />
                  <span className="absolute inset-0 rounded-full border-2 border-primary/40 ai-radar-ring-delay-1" />
                  <span className="absolute inset-0 rounded-full border-2 border-rose-500/30 ai-radar-ring-delay-2" />
                  <div className="relative w-16 h-16 rounded-full gradient-hero flex items-center justify-center text-white shadow-glow ai-heartbeat">
                    <Droplet className="w-8 h-8 fill-white" />
                  </div>
                </div>

                <div className="relative space-y-2 max-w-sm w-full">
                  <div className="text-base sm:text-lg font-extrabold text-foreground flex items-center justify-center gap-2">
                    <Sparkles className="w-4 h-4 text-primary animate-spin" />
                    AI Matching in Progress…
                  </div>
                  <p className="text-xs sm:text-sm text-muted-foreground min-h-[1.25rem] transition-all">
                    {SCAN_STEPS[scanStep]}
                  </p>

                  {/* Animated sweeping progress bar */}
                  <div className="w-full h-2.5 rounded-full bg-primary/15 overflow-hidden relative mt-3">
                    <div
                      className="h-full rounded-full gradient-hero transition-all duration-500 ease-out relative overflow-hidden"
                      style={{ width: `${scanProgress}%` }}
                    >
                      <div className="absolute inset-y-0 w-1/2 bg-white/40 blur-sm ai-scan-bar" />
                    </div>
                  </div>
                </div>
              </div>
            ) : matchError ? (
              <div className="glass-card rounded-2xl p-10 text-center text-muted-foreground space-y-3">
                <AlertCircle className="w-8 h-8 text-destructive mx-auto" />
                <p className="text-sm">{matchError}</p>
                <Button variant="outline" size="sm" onClick={() => runMatching(request)}>
                  Retry AI Donor Match
                </Button>
              </div>
            ) : rankedDonors.length === 0 ? (
              <div className="glass-card rounded-2xl p-10 text-center text-muted-foreground space-y-3">
                <AlertCircle className="w-8 h-8 text-primary/40 mx-auto" />
                <p>No available compatible donors found within search radius.</p>
                <Button variant="outline" size="sm" onClick={() => runMatching(request)}>
                  <RotateCcw className="w-3.5 h-3.5 mr-1.5" /> Scan Again
                </Button>
              </div>
            ) : (
              <div key={revealKey} className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {rankedDonors.map((donor, idx) => (
                  <DonorMatchCard
                    key={donor.id}
                    donor={donor}
                    rank={idx + 1}
                    isInvited={invitedIds.has(donor.id)}
                    inviting={invitingId === donor.id}
                    isNotified={notifiedIds.has(donor.id)}
                    notifying={notifyingId === donor.id}
                    onInvite={() => handleInviteDonor(donor)}
                    onNotify={() => handleNotifyDonor(donor)}
                  />
                ))}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}

function DonorMatchCard({
  donor,
  rank,
  isInvited,
  inviting,
  isNotified,
  notifying,
  onInvite,
  onNotify,
}: {
  donor: ScoredDonor;
  rank: number;
  isInvited: boolean;
  inviting: boolean;
  isNotified: boolean;
  notifying: boolean;
  onInvite: () => void;
  onNotify: () => void;
}) {
  const [imgBroken, setImgBroken] = useState(false);
  const safeName = donor.full_name || "Donor";
  const initials =
    safeName
      .split(" ")
      .filter(Boolean)
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "DR";

  return (
    <div
      style={{ animationDelay: `${Math.min(rank - 1, 8) * 95}ms` }}
      className={`ai-card-reveal glass-card rounded-2xl p-5 hover:shadow-glow transition-all flex flex-col justify-between space-y-4 relative overflow-hidden border border-white/20 ${
        rank <= 3 ? "pt-9" : ""
      }`}
    >
      {rank <= 3 && (
        <div className="absolute top-0 right-0 bg-primary text-primary-foreground text-[10px] uppercase tracking-wider font-extrabold px-3 py-1 rounded-bl-xl shadow-glow">
          Top #{rank} Match
        </div>
      )}

      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {donor.avatar_url && !imgBroken ? (
              <img
                src={donor.avatar_url}
                alt={safeName}
                onError={() => setImgBroken(true)}
                className="w-12 h-12 rounded-2xl object-cover border-2 border-primary/30 shadow-md shrink-0"
              />
            ) : (
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-primary/15 to-rose-500/20 border border-primary/20 flex items-center justify-center font-extrabold text-primary text-sm shrink-0">
                {initials}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-lg sm:text-xl font-bold break-words">{safeName}</span>
                <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary font-bold text-xs shrink-0">
                  {donor.blood_group}
                </span>
              </div>
              <div className="text-xs sm:text-sm text-muted-foreground mt-0.5">
                {formatDistance(donor.distanceKm)} away
              </div>
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="text-xl sm:text-2xl font-extrabold text-primary font-mono">
              {Number.isFinite(donor.matchScore) ? donor.matchScore : 0}%
            </div>
            <div className="text-[10px] uppercase text-muted-foreground tracking-wider font-semibold">
              Match Score
            </div>
          </div>
        </div>

        {/* AI Reasons */}
        <div className="mt-4 flex flex-wrap gap-1.5">
          {(donor.reasons || []).map((r, i) => (
            <span
              key={i}
              className="px-2.5 py-0.5 rounded-md bg-emerald-500/10 text-emerald-700 text-xs font-medium border border-emerald-500/20"
            >
              ✓ {r}
            </span>
          ))}
        </div>

        <div className="mt-3 text-xs text-muted-foreground space-y-0.5">
          <div>Available Days: {(donor.available_days || []).join(", ") || "All"}</div>
          <div>
            Available Hours: {donor.start_time || "09:00"} – {donor.end_time || "18:00"}
          </div>
        </div>
      </div>

      <div className="pt-4 border-t border-border/70 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <Button
          onClick={onNotify}
          disabled={notifying}
          variant={isNotified ? "outline" : "default"}
          className={`w-full h-12 rounded-2xl text-sm sm:text-base font-extrabold tracking-tight transition-all active:scale-[0.98] cursor-pointer ${
            !isNotified
              ? "gradient-hero text-white shadow-lg shadow-red-500/25 hover:opacity-95"
              : "bg-emerald-500/10 border-2 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15"
          }`}
        >
          {notifying ? (
            <Loader2 className="w-5 h-5 mr-2 animate-spin" />
          ) : isNotified ? (
            <CheckCircle2 className="w-5 h-5 mr-2" />
          ) : (
            <BellRing className="w-5 h-5 mr-2" />
          )}
          {isNotified ? "Alert Sent (Resend)" : "Notify"}
        </Button>

        <Button
          onClick={onInvite}
          disabled={inviting}
          className="w-full h-12 rounded-2xl text-sm sm:text-base font-extrabold tracking-tight bg-[#25D366] hover:bg-[#1fb858] text-white shadow-lg shadow-emerald-500/25 transition-all active:scale-[0.98] cursor-pointer"
        >
          {inviting ? (
            <Loader2 className="w-5 h-5 mr-2 animate-spin" />
          ) : (
            <MessageCircle className="w-5 h-5 mr-2 fill-white/20" />
          )}
          {isInvited ? "Re-invite WA" : "WhatsApp"}
        </Button>
      </div>
    </div>
  );
}
