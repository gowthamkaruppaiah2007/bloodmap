import { useState, useEffect, useMemo, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Droplet,
  Plus,
  MapPin,
  Loader2,
  CheckCircle2,
  Clock,
  Search,
  Filter,
  MessageCircle,
  Heart,
  Sparkles,
  AlertTriangle,
  BellRing,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { BLOOD_GROUPS, type Donor } from "@/lib/donors";
import { isBloodCompatible } from "@/lib/ml.functions";
import { buildWhatsAppUrl } from "@/lib/distance";
import {
  getCurrentCoordinates,
  playMatchSuccessSound,
  triggerHaptic,
  triggerMatchSuccessVibration,
} from "@/lib/device";
import { getLocalDatetimeMin, isRequestExpired } from "@/lib/requests";
import { sendDonorPushNotification } from "@/lib/fcm";
import Navbar from "@/components/Navbar";

export interface BloodRequest {
  id: string;
  user_id: string;
  patient_name: string | null;
  blood_group: string;
  units_needed: number;
  urgency: "low" | "normal" | "high" | "critical";
  status: "open" | "matched" | "fulfilled" | "cancelled" | "expired";
  latitude: number;
  longitude: number;
  needed_by: string | null;
  reason: string | null;
  notes: string | null;
  created_at: string;
}

export default function BloodRequests() {
  const navigate = useNavigate();
  const [requests, setRequests] = useState<BloodRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [donorProfile, setDonorProfile] = useState<Donor | null>(null);
  const [filterTab, setFilterTab] = useState<"all" | "mine" | "others" | "matching">("all");
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [query, setQuery] = useState("");

  // Create request modal state
  const [openModal, setOpenModal] = useState(false);
  const [patientName, setPatientName] = useState("");
  const [bloodGroup, setBloodGroup] = useState("O+");
  const [units, setUnits] = useState<number | string>(1);
  const [urgency, setUrgency] = useState<"low" | "normal" | "high" | "critical">("normal");
  const [neededBy, setNeededBy] = useState("");
  const [reason, setReason] = useState("");
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locLoading, setLocLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showManualCoords, setShowManualCoords] = useState(false);
  const [manualLat, setManualLat] = useState("");
  const [manualLng, setManualLng] = useState("");
  const [createdRequestId, setCreatedRequestId] = useState<string | null>(null);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    document.title = "Blood Requests · BloodMap AI";
    fetchUserAndRequests();
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, []);

  function finishCreateRedirect(targetId: string) {
    if (redirectTimerRef.current) {
      clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = null;
    }
    setCreatedRequestId(null);
    navigate(`/requests/${targetId}`);
  }

  async function fetchUserAndRequests() {
    setLoading(true);
    try {
      const { data: u } = await supabase.auth.getUser();
      if (u.user) {
        setCurrentUserId(u.user.id);
        // Fetch donor profile if user is a registered donor
        const { data: dData } = await supabase
          .from("donors")
          .select("*")
          .eq("user_id", u.user.id)
          .maybeSingle();
        if (dData) {
          setDonorProfile(dData as Donor);
        }
      }

      // Fetch own requests & open requests via Security Definer RPC
      const [{ data: ownData, error: ownErr }, { data: openRpcData, error: rpcErr }] =
        await Promise.all([
          supabase.from("blood_requests").select("*").order("created_at", { ascending: false }),
          supabase.rpc("get_open_blood_requests"),
        ]);

      if (ownErr && rpcErr) {
        toast.error(ownErr.message || rpcErr.message || "Failed to load blood requests.");
      }

      const reqMap = new Map<string, BloodRequest>();

      ((openRpcData as Partial<BloodRequest>[] | null) || []).forEach((r) => {
        if (r.id) {
          reqMap.set(r.id, {
            id: r.id,
            user_id: r.user_id || "",
            patient_name: r.patient_name || "Emergency Patient",
            blood_group: r.blood_group || "O+",
            units_needed: r.units_needed || 1,
            urgency: (r.urgency as BloodRequest["urgency"]) || "normal",
            status: (r.status as BloodRequest["status"]) || "open",
            latitude: Number.isFinite(r.latitude) ? (r.latitude as number) : 0,
            longitude: Number.isFinite(r.longitude) ? (r.longitude as number) : 0,
            needed_by: r.needed_by || null,
            reason: r.reason || null,
            notes: r.notes || null,
            created_at: r.created_at || new Date().toISOString(),
          });
        }
      });

      ((ownData as BloodRequest[] | null) || []).forEach((r) => {
        reqMap.set(r.id, r);
      });

      const merged = Array.from(reqMap.values())
        .filter((r) => !isRequestExpired(r.needed_by, r.status))
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

      setRequests(merged);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to load blood requests.");
    } finally {
      setLoading(false);
    }
  }

  async function captureLocation() {
    triggerHaptic();
    setLocLoading(true);
    try {
      const position = await getCurrentCoordinates();
      setCoords(position);
      setManualLat(position.lat.toFixed(5));
      setManualLng(position.lng.toFixed(5));
      setShowManualCoords(false);
      toast.success("Location captured successfully");
    } catch (err: unknown) {
      toast.error((err as Error)?.message || "Location access denied");
      setShowManualCoords(true);
    } finally {
      setLocLoading(false);
    }
  }

  function applyManualCoords() {
    const lat = parseFloat(manualLat);
    const lng = parseFloat(manualLng);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      return toast.error("Enter a valid latitude between -90 and 90.");
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      return toast.error("Enter a valid longitude between -180 and 180.");
    }
    setCoords({ lat, lng });
    toast.success("Coordinates saved.");
  }

  async function handleCreateRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!coords) return toast.error("Capture GPS location for request");
    setSubmitting(true);
    try {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) {
        toast.error("Please sign in to create a blood request.");
        navigate("/auth");
        return;
      }

      const rawUnits = typeof units === "number" ? units : parseInt(String(units), 10);
      const parsedUnits = Number.isFinite(rawUnits) ? Math.min(20, Math.max(1, rawUnits)) : 1;

      let neededByIso: string | null = null;
      if (neededBy) {
        const dt = new Date(neededBy);
        if (Number.isNaN(dt.getTime())) {
          toast.error("Please enter a valid date for 'Needed By'.");
          return;
        }
        if (dt.getTime() < Date.now()) {
          toast.error("'Needed By' date & time cannot be in the past.");
          return;
        }
        neededByIso = dt.toISOString();
      }

      const { data, error } = await supabase
        .from("blood_requests")
        .insert({
          user_id: u.user.id,
          patient_name: patientName.trim() || "Emergency Patient",
          blood_group: bloodGroup,
          units_needed: parsedUnits,
          urgency,
          latitude: coords.lat,
          longitude: coords.lng,
          needed_by: neededByIso,
          reason: reason.trim() || null,
          status: "open",
        })
        .select()
        .single();

      if (error || !data) {
        toast.error(error?.message || "Could not create blood request.");
        return;
      }

      toast.success("Blood request created successfully!");
      setOpenModal(false);
      setCreatedRequestId(data.id);
      void triggerMatchSuccessVibration();
      playMatchSuccessSound();

      // Automatically push FCM alert to all eligible compatible donors immediately
      void sendDonorPushNotification({
        mode: "compatible",
        requestId: data.id,
        bloodGroup,
        urgency,
      }).then((res) => {
        if (res.ok && res.sent > 0) {
          toast.success(
            `FCM alert sent to ${res.sent} eligible donor ${res.sent === 1 ? "device" : "devices"}!`,
          );
        } else if (res.ok && res.sent === 0) {
          toast.message("No eligible donors have FCM push alerts enabled right now.");
        } else if (res.error) {
          console.warn("[FCM] Auto-notify on create:", res.error);
        }
      });

      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = setTimeout(() => {
        setCreatedRequestId(null);
        navigate(`/requests/${data.id}`);
      }, 1900);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to create blood request.");
    } finally {
      setSubmitting(false);
    }
  }

  // Filter logic
  const filteredRequests = useMemo(() => {
    return requests.filter((r) => {
      // Status filter
      if (filterStatus !== "all" && r.status !== filterStatus) return false;

      // Tab filter
      if (filterTab === "mine") {
        if (!currentUserId || r.user_id !== currentUserId) return false;
      } else if (filterTab === "others") {
        if (currentUserId && r.user_id === currentUserId) return false;
      } else if (filterTab === "matching") {
        if (!donorProfile) return false;
        // Donor can donate if donor's blood group can be given to recipient group r.blood_group
        const canDonate = isBloodCompatible(donorProfile.blood_group, r.blood_group);
        if (!canDonate || r.status !== "open") return false;
      }

      // Search query filter
      if (query.trim()) {
        const q = query.toLowerCase();
        const matchName = r.patient_name?.toLowerCase().includes(q);
        const matchGroup = r.blood_group.toLowerCase().includes(q);
        const matchReason = r.reason?.toLowerCase().includes(q);
        if (!matchName && !matchGroup && !matchReason) return false;
      }
      return true;
    });
  }, [requests, filterStatus, filterTab, query, currentUserId, donorProfile]);

  const matchingCount = useMemo(() => {
    if (!donorProfile) return 0;
    return requests.filter(
      (r) => r.status === "open" && isBloodCompatible(donorProfile.blood_group, r.blood_group),
    ).length;
  }, [requests, donorProfile]);

  const openCount = useMemo(() => requests.filter((r) => r.status === "open").length, [requests]);
  const criticalCount = useMemo(
    () => requests.filter((r) => r.status === "open" && r.urgency === "critical").length,
    [requests],
  );
  const myCount = useMemo(
    () => (currentUserId ? requests.filter((r) => r.user_id === currentUserId).length : 0),
    [requests, currentUserId],
  );
  const othersCount = useMemo(
    () =>
      currentUserId ? requests.filter((r) => r.user_id !== currentUserId).length : requests.length,
    [requests, currentUserId],
  );
  const myFilteredRequests = useMemo(
    () => (currentUserId ? filteredRequests.filter((r) => r.user_id === currentUserId) : []),
    [filteredRequests, currentUserId],
  );
  const othersFilteredRequests = useMemo(
    () =>
      currentUserId
        ? filteredRequests.filter((r) => r.user_id !== currentUserId)
        : filteredRequests,
    [filteredRequests, currentUserId],
  );

  return (
    <div className="min-h-screen bg-[var(--gradient-soft)] flex flex-col">
      {/* Shared Responsive Header */}
      <Navbar />

      <main className="max-w-7xl mx-auto px-4 py-6 sm:py-8 space-y-6 flex-1 w-full">
        {/* Banner for Donors */}
        {donorProfile && matchingCount > 0 && (
          <div className="glass-card rounded-2xl p-4 md:p-5 border-l-4 border-l-emerald-500 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-emerald-500/5 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 text-emerald-600 flex items-center justify-center shrink-0">
                <Heart className="w-6 h-6 fill-emerald-600" />
              </div>
              <div>
                <h3 className="font-bold text-foreground text-base">
                  You match {matchingCount} urgent blood{" "}
                  {matchingCount === 1 ? "request" : "requests"}!
                </h3>
                <p className="text-xs text-muted-foreground">
                  Your blood group{" "}
                  <span className="font-bold text-foreground">{donorProfile.blood_group}</span> can
                  save lives. View requests you can donate to below.
                </p>
              </div>
            </div>
            <Button
              onClick={() => setFilterTab("matching")}
              size="sm"
              className="bg-emerald-600 hover:bg-emerald-700 text-white shadow-glow shrink-0 w-full sm:w-auto"
            >
              View Matching Requests ({matchingCount})
            </Button>
          </div>
        )}

        {/* Attractive Centered Hero Card with BIG Create Request Button */}
        <section className="rounded-3xl gradient-hero text-white p-6 sm:p-10 shadow-2xl relative overflow-hidden">
          <div className="absolute -top-20 -right-20 w-72 h-72 rounded-full bg-white/15 blur-3xl pointer-events-none" />
          <div className="absolute -bottom-24 -left-20 w-72 h-72 rounded-full bg-black/20 blur-3xl pointer-events-none" />

          <div className="relative z-10 flex flex-col items-center text-center max-w-2xl mx-auto space-y-5">
            <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-white/20 backdrop-blur-md border border-white/25 text-xs font-bold uppercase tracking-wider">
              <Sparkles className="w-3.5 h-3.5" /> Real-Time Emergency Network
            </span>

            <div className="space-y-2">
              <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-tight flex items-center justify-center gap-2.5 flex-wrap">
                <Droplet className="w-8 h-8 sm:w-10 sm:h-10 fill-white text-white shrink-0" />
                <span>Emergency Blood Requests</span>
              </h1>
              <p className="text-sm sm:text-base text-white/90 max-w-xl mx-auto">
                Need blood urgently? Post a request in seconds and match with verified compatible
                donors near you using BloodMap AI.
              </p>
            </div>

            {/* BIG Centered Create Request Button */}
            <div className="pt-2 w-full flex justify-center">
              <Button
                onClick={() => {
                  triggerHaptic();
                  setOpenModal(true);
                }}
                size="lg"
                className="bg-white text-red-600 hover:bg-white/95 font-extrabold text-lg sm:text-xl px-10 sm:px-14 py-7 sm:py-8 rounded-2xl shadow-2xl hover:scale-105 active:scale-95 transition-transform w-full sm:w-auto cursor-pointer ring-4 ring-white/30"
              >
                <Plus className="w-6 h-6 sm:w-7 sm:h-7 mr-2 stroke-[3]" /> Create Blood Request
              </Button>
            </div>

            {/* Quick Live Stats Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 w-full pt-4">
              <div className="rounded-2xl bg-white/15 backdrop-blur-md border border-white/20 px-3 py-2.5">
                <div className="text-xl sm:text-2xl font-extrabold leading-none">{openCount}</div>
                <div className="text-[11px] uppercase tracking-wider text-white/80 font-semibold mt-1">
                  Open
                </div>
              </div>
              <div className="rounded-2xl bg-white/15 backdrop-blur-md border border-white/20 px-3 py-2.5">
                <div className="text-xl sm:text-2xl font-extrabold leading-none flex items-center justify-center gap-1">
                  {criticalCount > 0 && <AlertTriangle className="w-4 h-4 text-amber-300" />}
                  {criticalCount}
                </div>
                <div className="text-[11px] uppercase tracking-wider text-white/80 font-semibold mt-1">
                  Critical
                </div>
              </div>
              <div className="rounded-2xl bg-white/15 backdrop-blur-md border border-white/20 px-3 py-2.5">
                <div className="text-xl sm:text-2xl font-extrabold leading-none">
                  {donorProfile ? matchingCount : requests.length}
                </div>
                <div className="text-[11px] uppercase tracking-wider text-white/80 font-semibold mt-1">
                  {donorProfile ? "Matching You" : "Total"}
                </div>
              </div>
              <div className="rounded-2xl bg-white/15 backdrop-blur-md border border-white/20 px-3 py-2.5">
                <div className="text-xl sm:text-2xl font-extrabold leading-none">{myCount}</div>
                <div className="text-[11px] uppercase tracking-wider text-white/80 font-semibold mt-1">
                  My Requests
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Search & Filter Control Bar */}
        <section className="glass-card rounded-3xl p-4 sm:p-5 space-y-4 border border-border/80 shadow-md">
          {/* Tabs */}
          <div className="flex flex-wrap items-center gap-2 border-b pb-3">
            <button
              onClick={() => setFilterTab("all")}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition ${
                filterTab === "all"
                  ? "bg-primary text-primary-foreground shadow-glow"
                  : "bg-muted/50 text-muted-foreground hover:bg-muted"
              }`}
            >
              All ({requests.length})
            </button>

            {currentUserId && (
              <button
                onClick={() => setFilterTab("mine")}
                className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition ${
                  filterTab === "mine"
                    ? "bg-primary text-primary-foreground shadow-glow"
                    : "bg-muted/50 text-muted-foreground hover:bg-muted"
                }`}
              >
                My Requests ({myCount})
              </button>
            )}

            <button
              onClick={() => setFilterTab("others")}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition ${
                filterTab === "others"
                  ? "bg-primary text-primary-foreground shadow-glow"
                  : "bg-muted/50 text-muted-foreground hover:bg-muted"
              }`}
            >
              Others&apos; Requests ({othersCount})
            </button>

            {donorProfile && (
              <button
                onClick={() => setFilterTab("matching")}
                className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition flex items-center gap-1.5 ${
                  filterTab === "matching"
                    ? "bg-emerald-600 text-white shadow-glow"
                    : "bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20"
                }`}
              >
                <Heart className="w-3.5 h-3.5 fill-current" />
                Matching You ({matchingCount})
              </button>
            )}
          </div>

          {/* Search bar & Dropdowns */}
          <div className="flex flex-col sm:flex-row gap-3 items-center">
            <div className="flex-1 relative w-full">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-9"
                placeholder="Search by patient, blood group (e.g. O+), or reason"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <Filter className="w-4 h-4 text-muted-foreground shrink-0" />
              <Select value={filterStatus} onValueChange={setFilterStatus}>
                <SelectTrigger className="w-full sm:w-[150px]">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  <SelectItem value="open">Open</SelectItem>
                  <SelectItem value="matched">Matched</SelectItem>
                  <SelectItem value="fulfilled">Fulfilled</SelectItem>
                  <SelectItem value="cancelled">Cancelled</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </section>

        {/* Separated Requests Sections */}
        <section className="space-y-8">
          {loading ? (
            <div className="grid place-items-center py-16 text-muted-foreground">
              <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </div>
          ) : filteredRequests.length === 0 ? (
            <div className="glass-card rounded-2xl p-12 text-center text-muted-foreground space-y-4">
              <Droplet className="w-12 h-12 text-primary/30 mx-auto" />
              <h3 className="text-xl font-semibold text-foreground">No blood requests found</h3>
              <p className="text-sm max-w-sm mx-auto">
                {filterTab === "matching"
                  ? "No open blood requests currently match your blood group."
                  : filterTab === "others"
                    ? "No blood requests from other users right now."
                    : "Need urgent blood for yourself or a family member? Create a request to match with live donors."}
              </p>
              <Button onClick={() => setOpenModal(true)} className="shadow-glow">
                <Plus className="w-4 h-4 mr-2" /> Create Request Now
              </Button>
            </div>
          ) : filterTab === "all" ? (
            <>
              {/* Own Requests Section */}
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 border-b border-border pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-primary" />
                    <h2 className="text-lg sm:text-xl font-extrabold text-foreground">
                      My Blood Requests
                    </h2>
                  </div>
                  <span className="text-xs font-bold px-3 py-1 rounded-full bg-primary/10 text-primary">
                    {myFilteredRequests.length}
                  </span>
                </div>

                {myFilteredRequests.length === 0 ? (
                  <div className="glass-card rounded-2xl p-8 text-center text-sm text-muted-foreground">
                    You haven&apos;t created any blood requests yet.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {myFilteredRequests.map((req) => (
                      <RequestCard key={req.id} request={req} donorProfile={donorProfile} isOwner />
                    ))}
                  </div>
                )}
              </div>

              {/* Others' Requests Section */}
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 border-b border-border pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                    <h2 className="text-lg sm:text-xl font-extrabold text-foreground">
                      Others&apos; Blood Requests
                    </h2>
                  </div>
                  <span className="text-xs font-bold px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                    {othersFilteredRequests.length}
                  </span>
                </div>

                {othersFilteredRequests.length === 0 ? (
                  <div className="glass-card rounded-2xl p-8 text-center text-sm text-muted-foreground">
                    No active blood requests from other users right now.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {othersFilteredRequests.map((req) => (
                      <RequestCard
                        key={req.id}
                        request={req}
                        donorProfile={donorProfile}
                        isOwner={false}
                      />
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredRequests.map((req) => (
                <RequestCard
                  key={req.id}
                  request={req}
                  donorProfile={donorProfile}
                  isOwner={Boolean(currentUserId && req.user_id === currentUserId)}
                />
              ))}
            </div>
          )}
        </section>
      </main>

      {/* Create Request Modal */}
      {openModal && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 overflow-y-auto"
          onClick={() => setOpenModal(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-background p-5 sm:p-6 shadow-2xl space-y-5 my-8 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b pb-3">
              <h2 className="text-xl font-bold flex items-center gap-2 text-primary">
                <Droplet className="w-6 h-6 fill-primary" /> Create Emergency Blood Request
              </h2>
              <button
                type="button"
                onClick={() => setOpenModal(false)}
                className="text-muted-foreground hover:text-foreground text-sm font-semibold p-1"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateRequest} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="pt-name">Patient Full Name</Label>
                <Input
                  id="pt-name"
                  placeholder="e.g. John Doe"
                  required
                  value={patientName}
                  onChange={(e) => setPatientName(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>Required Blood Group</Label>
                  <Select value={bloodGroup} onValueChange={setBloodGroup}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {BLOOD_GROUPS.map((g) => (
                        <SelectItem key={g} value={g}>
                          {g}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="units">Units Needed</Label>
                  <Input
                    id="units"
                    type="number"
                    min={1}
                    max={20}
                    required
                    value={units}
                    onChange={(e) => setUnits(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>Urgency Level</Label>
                  <Select
                    value={urgency}
                    onValueChange={(v) => setUrgency(v as "low" | "normal" | "high" | "critical")}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="low">Low (Routine)</SelectItem>
                      <SelectItem value="normal">Normal</SelectItem>
                      <SelectItem value="high">High (Urgent)</SelectItem>
                      <SelectItem value="critical">Critical (Immediate)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="needed-by">Needed By Date</Label>
                  <Input
                    id="needed-by"
                    type="datetime-local"
                    min={openModal ? getLocalDatetimeMin() : undefined}
                    value={neededBy}
                    onChange={(e) => setNeededBy(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label>Location GPS</Label>
                <button
                  type="button"
                  disabled={locLoading}
                  onClick={captureLocation}
                  className="w-full rounded-xl border border-dashed border-primary/40 bg-primary/5 p-3 flex items-center justify-between hover:bg-primary/10 transition disabled:opacity-60"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <MapPin className="w-5 h-5 text-primary shrink-0" />
                    <span className="text-sm font-medium truncate">
                      {coords
                        ? `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`
                        : "Tap to set GPS location"}
                    </span>
                  </div>
                  {locLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin text-primary shrink-0" />
                  ) : coords ? (
                    <CheckCircle2 className="w-4 h-4 text-green-600 shrink-0" />
                  ) : null}
                </button>
                <button
                  type="button"
                  onClick={() => setShowManualCoords((v) => !v)}
                  className="text-xs text-primary hover:underline font-medium"
                >
                  {showManualCoords
                    ? "Hide manual coordinates"
                    : "GPS unavailable? Enter coordinates manually"}
                </button>
                {showManualCoords && (
                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 pt-1">
                    <Input
                      type="number"
                      step="any"
                      placeholder="Latitude"
                      value={manualLat}
                      onChange={(e) => setManualLat(e.target.value)}
                    />
                    <Input
                      type="number"
                      step="any"
                      placeholder="Longitude"
                      value={manualLng}
                      onChange={(e) => setManualLng(e.target.value)}
                    />
                    <Button type="button" variant="outline" onClick={applyManualCoords}>
                      Set
                    </Button>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="reason">Reason / Medical Notes (Optional)</Label>
                <Input
                  id="reason"
                  placeholder="e.g. Surgery at St. Jude Hospital"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3">
                <BellRing className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <span className="text-sm font-semibold text-foreground block">
                    Automatic FCM push alert enabled
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    All eligible, available compatible donors (90-day donation gap checked) will
                    immediately receive a push notification when this request is created.
                  </span>
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => setOpenModal(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting} className="flex-1 shadow-glow">
                  {submitting && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
                  Submit & Match Donors
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Full-Screen Animated Tick Celebration on Request Creation */}
      {createdRequestId && (
        <div
          onClick={() => finishCreateRedirect(createdRequestId)}
          role="status"
          aria-live="polite"
          className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-black/55 backdrop-blur-md save-overlay-animate p-6 cursor-pointer"
        >
          <div className="relative flex flex-col items-center space-y-6">
            <div className="relative w-32 h-32 flex items-center justify-center">
              <span className="absolute inset-0 rounded-full border-4 border-emerald-400/70 save-ring-1" />
              <span className="absolute inset-0 rounded-full border-4 border-emerald-300/60 save-ring-2" />
              <div className="relative w-28 h-28 rounded-full bg-gradient-to-br from-emerald-400 to-emerald-600 shadow-2xl shadow-emerald-500/50 flex items-center justify-center save-circle-animate">
                <svg className="w-16 h-16 text-white" viewBox="0 0 52 52" fill="none">
                  <path
                    d="M14 27.5 L22.5 36 L38.5 18"
                    stroke="currentColor"
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="save-tick-path"
                  />
                </svg>
              </div>
            </div>

            <div className="text-center space-y-1.5">
              <h2 className="text-3xl font-extrabold text-white tracking-tight drop-shadow">
                Request Created!
              </h2>
              <p className="text-sm text-white/85 font-medium">
                Tap anywhere or wait a moment to run AI Donor Match…
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function RequestCard({
  request,
  donorProfile,
  isOwner,
}: {
  request: BloodRequest;
  donorProfile: Donor | null;
  isOwner: boolean;
}) {
  const isCompatibleDonor =
    donorProfile &&
    request.status === "open" &&
    isBloodCompatible(donorProfile.blood_group, request.blood_group);

  const urgencyColors: Record<string, string> = {
    critical: "bg-red-600 text-white font-bold animate-pulse",
    high: "bg-orange-500 text-white font-semibold",
    normal: "bg-blue-500 text-white",
    low: "bg-gray-400 text-white",
  };

  const statusColors: Record<string, string> = {
    open: "border-emerald-500 text-emerald-600 bg-emerald-50",
    matched: "border-blue-500 text-blue-600 bg-blue-50",
    fulfilled: "border-purple-500 text-purple-600 bg-purple-50",
    cancelled: "border-gray-400 text-gray-500 bg-gray-50",
    expired: "border-red-400 text-red-500 bg-red-50",
  };

  const donateMsg = `Hello,\n\nI saw your blood request on BloodMap AI for ${request.blood_group} blood (${request.units_needed} units).\nI am a compatible registered donor (${donorProfile?.blood_group}) and ready to donate!\n\nPlease contact me to coordinate.`;
  const offerUrl = donorProfile ? buildWhatsAppUrl(donorProfile.whatsapp_number, donateMsg) : "#";
  const createdDate = new Date(request.created_at);
  const createdLabel = Number.isNaN(createdDate.getTime()) ? "—" : createdDate.toLocaleDateString();
  const neededByDate = request.needed_by ? new Date(request.needed_by) : null;
  const neededByLabel =
    neededByDate && !Number.isNaN(neededByDate.getTime())
      ? neededByDate.toLocaleString(undefined, {
          dateStyle: "medium",
          timeStyle: "short",
        })
      : null;
  const hasCoords = Number.isFinite(request.latitude) && Number.isFinite(request.longitude);

  return (
    <div className="glass-card rounded-2xl p-5 hover:shadow-glow transition-all flex flex-col justify-between space-y-4 relative border border-white/20">
      {/* Donor compatibility badge */}
      {isCompatibleDonor && (
        <div className="bg-emerald-600 text-white text-[11px] font-bold px-3 py-1 rounded-full flex items-center gap-1.5 w-fit shadow-sm">
          <CheckCircle2 className="w-3.5 h-3.5" /> Compatible Donor Match - You Can Donate!
        </div>
      )}

      <div>
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-bold text-lg">{request.patient_name || "Emergency Patient"}</div>
            <div className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5 flex-wrap">
              <Clock className="w-3 h-3 shrink-0" />
              Created {createdLabel}
              {isOwner && <span className="ml-1 text-primary font-semibold">(Your Request)</span>}
            </div>
          </div>

          <span className="px-3 py-1 rounded-full bg-primary text-primary-foreground font-bold text-base shadow-glow shrink-0">
            {request.blood_group}
          </span>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <span
            className={`px-2.5 py-0.5 rounded-full text-xs uppercase tracking-wide ${urgencyColors[request.urgency] || urgencyColors.normal}`}
          >
            {request.urgency} urgency
          </span>
          <span
            className={`px-2.5 py-0.5 rounded-full text-xs uppercase tracking-wide border ${statusColors[request.status] || statusColors.open}`}
          >
            {request.status}
          </span>
          <span className="px-2.5 py-0.5 rounded-full text-xs bg-muted text-muted-foreground font-medium">
            {request.units_needed} {request.units_needed === 1 ? "unit" : "units"}
          </span>
        </div>

        {request.reason && (
          <p className="mt-3 text-sm text-muted-foreground line-clamp-2">{request.reason}</p>
        )}
      </div>

      <div className="pt-3 border-t flex flex-col gap-2">
        <div className="text-xs text-muted-foreground flex items-center justify-between gap-2 flex-wrap">
          <span className="flex items-center gap-1">
            <MapPin className="w-3.5 h-3.5 text-primary" />
            {hasCoords
              ? `${request.latitude.toFixed(2)}, ${request.longitude.toFixed(2)}`
              : "Location pending"}
          </span>
          {neededByLabel && (
            <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              By {neededByLabel}
            </span>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-2 pt-1">
          <Button asChild variant="outline" size="sm" className="flex-1">
            <Link to={`/requests/${request.id}`}>
              {isOwner ? "View Details & Matches" : "View Map & Contact"}
            </Link>
          </Button>

          {isCompatibleDonor && donorProfile && offerUrl !== "#" && (
            <Button
              asChild
              size="sm"
              className="bg-emerald-600 hover:bg-emerald-700 text-white shadow-glow"
            >
              <a href={offerUrl} target="_blank" rel="noreferrer">
                <MessageCircle className="w-4 h-4 mr-1" /> Offer Donation
              </a>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
