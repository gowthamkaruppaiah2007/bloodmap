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
  ArrowRight,
  Navigation,
  X,
  Users,
  UserCheck,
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

      <main className="max-w-7xl mx-auto px-3.5 sm:px-6 pt-4 sm:pt-7 pb-12 space-y-5 sm:space-y-6 flex-1 w-full">
        {/* Compatible Donor Match Alert Banner */}
        {donorProfile && matchingCount > 0 && (
          <div className="rounded-3xl p-4 sm:p-5 bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-500 text-white shadow-lg shadow-emerald-600/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3.5">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center shrink-0 ring-2 ring-white/25">
                <Heart className="w-6 h-6 fill-white text-white ai-heartbeat" />
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-white/85">
                  Life-Saving Match · {donorProfile.blood_group}
                </div>
                <h3 className="font-extrabold text-base sm:text-lg leading-snug">
                  You match {matchingCount} urgent blood{" "}
                  {matchingCount === 1 ? "request" : "requests"}!
                </h3>
              </div>
            </div>
            <Button
              onClick={() => {
                triggerHaptic();
                setFilterTab("matching");
              }}
              className="bg-white text-emerald-700 hover:bg-white/95 font-extrabold rounded-2xl h-11 px-5 shadow-md shrink-0 w-full sm:w-auto active:scale-[0.98] transition-transform cursor-pointer"
            >
              View Matching ({matchingCount})
              <ArrowRight className="w-4 h-4 ml-1.5" />
            </Button>
          </div>
        )}

        {/* Mobile-First Hero Card with BIG Centered Create Request Button */}
        <section className="rounded-3xl gradient-hero text-white p-5 sm:p-10 shadow-2xl shadow-red-500/20 relative overflow-hidden">
          <div className="absolute -top-24 -right-24 w-72 h-72 rounded-full bg-white/15 blur-3xl pointer-events-none" />
          <div className="absolute -bottom-24 -left-24 w-72 h-72 rounded-full bg-black/20 blur-3xl pointer-events-none" />
          <div className="absolute top-6 right-8 opacity-10 pointer-events-none hidden sm:block">
            <Droplet className="w-36 h-36 fill-white" />
          </div>

          <div className="relative z-10 flex flex-col items-center text-center max-w-2xl mx-auto space-y-4 sm:space-y-5">
            <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/20 backdrop-blur-md border border-white/25 text-[11px] sm:text-xs font-bold uppercase tracking-wider">
              <span className="w-2 h-2 rounded-full bg-emerald-300 animate-pulse" />
              Real-Time Emergency Network
            </span>

            <div className="space-y-2">
              <h1 className="text-[28px] sm:text-5xl font-extrabold tracking-tight leading-[1.12] flex items-center justify-center gap-2 flex-wrap">
                <Droplet className="w-7 h-7 sm:w-10 sm:h-10 fill-white text-white shrink-0" />
                <span>Blood Requests</span>
              </h1>
              <p className="text-xs sm:text-base text-white/90 max-w-lg mx-auto leading-relaxed">
                Need blood urgently? Post a request in seconds and automatically notify eligible
                compatible donors nearby.
              </p>
            </div>

            {/* BIG Centered Create Request Button */}
            <div className="pt-1 sm:pt-2 w-full flex justify-center">
              <Button
                onClick={() => {
                  triggerHaptic();
                  setOpenModal(true);
                }}
                size="lg"
                className="bg-white text-red-600 hover:bg-white/95 font-extrabold text-base sm:text-xl px-6 sm:px-14 h-14 sm:h-16 rounded-2xl shadow-2xl shadow-black/20 hover:scale-[1.03] active:scale-[0.98] transition-all w-full sm:w-auto cursor-pointer ring-4 ring-white/30"
              >
                <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-red-100 text-red-600 flex items-center justify-center mr-2.5 shrink-0">
                  <Plus className="w-4 h-4 sm:w-5 sm:h-5 stroke-[3]" />
                </span>
                Create Blood Request
              </Button>
            </div>

            {/* Responsive 2x2 / 4-col Glass Stats Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 w-full pt-2 sm:pt-4">
              <button
                type="button"
                onClick={() => setFilterTab("all")}
                className="rounded-2xl bg-white/15 hover:bg-white/20 backdrop-blur-md border border-white/20 px-3 py-3 text-center transition cursor-pointer"
              >
                <div className="text-2xl sm:text-3xl font-extrabold leading-none tabular-nums">
                  {openCount}
                </div>
                <div className="text-[11px] uppercase tracking-wider text-white/85 font-semibold mt-1.5">
                  Open Now
                </div>
              </button>

              <button
                type="button"
                onClick={() => setFilterTab("all")}
                className="rounded-2xl bg-white/15 hover:bg-white/20 backdrop-blur-md border border-white/20 px-3 py-3 text-center transition cursor-pointer"
              >
                <div className="text-2xl sm:text-3xl font-extrabold leading-none flex items-center justify-center gap-1 tabular-nums">
                  {criticalCount > 0 && (
                    <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5 text-amber-300 animate-pulse" />
                  )}
                  {criticalCount}
                </div>
                <div className="text-[11px] uppercase tracking-wider text-white/85 font-semibold mt-1.5">
                  Critical
                </div>
              </button>

              <button
                type="button"
                onClick={() => setFilterTab(donorProfile ? "matching" : "others")}
                className="rounded-2xl bg-white/15 hover:bg-white/20 backdrop-blur-md border border-white/20 px-3 py-3 text-center transition cursor-pointer"
              >
                <div className="text-2xl sm:text-3xl font-extrabold leading-none tabular-nums">
                  {donorProfile ? matchingCount : othersCount}
                </div>
                <div className="text-[11px] uppercase tracking-wider text-white/85 font-semibold mt-1.5">
                  {donorProfile ? "Matching You" : "Others'"}
                </div>
              </button>

              <button
                type="button"
                onClick={() => currentUserId && setFilterTab("mine")}
                className="rounded-2xl bg-white/15 hover:bg-white/20 backdrop-blur-md border border-white/20 px-3 py-3 text-center transition cursor-pointer"
              >
                <div className="text-2xl sm:text-3xl font-extrabold leading-none tabular-nums">
                  {myCount}
                </div>
                <div className="text-[11px] uppercase tracking-wider text-white/85 font-semibold mt-1.5">
                  My Requests
                </div>
              </button>
            </div>
          </div>
        </section>

        {/* Sleek Mobile-First Filter & Search Control Bar */}
        <section className="glass-card rounded-3xl p-3.5 sm:p-5 space-y-3.5 border border-border/80 shadow-md">
          {/* Swipeable Pill Tabs on Mobile */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1">
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setFilterTab("all");
              }}
              className={`shrink-0 h-10 px-4 rounded-full text-xs sm:text-sm font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                filterTab === "all"
                  ? "gradient-hero text-white shadow-md shadow-red-500/20"
                  : "bg-muted/70 text-muted-foreground hover:bg-muted"
              }`}
            >
              <span>All</span>
              <span
                className={`text-[11px] px-1.5 py-0.5 rounded-full ${
                  filterTab === "all" ? "bg-white/25 text-white" : "bg-background/80"
                }`}
              >
                {requests.length}
              </span>
            </button>

            {currentUserId && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic();
                  setFilterTab("mine");
                }}
                className={`shrink-0 h-10 px-4 rounded-full text-xs sm:text-sm font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                  filterTab === "mine"
                    ? "gradient-hero text-white shadow-md shadow-red-500/20"
                    : "bg-muted/70 text-muted-foreground hover:bg-muted"
                }`}
              >
                <UserCheck className="w-3.5 h-3.5" />
                <span>Mine</span>
                <span
                  className={`text-[11px] px-1.5 py-0.5 rounded-full ${
                    filterTab === "mine" ? "bg-white/25 text-white" : "bg-background/80"
                  }`}
                >
                  {myCount}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setFilterTab("others");
              }}
              className={`shrink-0 h-10 px-4 rounded-full text-xs sm:text-sm font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                filterTab === "others"
                  ? "gradient-hero text-white shadow-md shadow-red-500/20"
                  : "bg-muted/70 text-muted-foreground hover:bg-muted"
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Others&apos;</span>
              <span
                className={`text-[11px] px-1.5 py-0.5 rounded-full ${
                  filterTab === "others" ? "bg-white/25 text-white" : "bg-background/80"
                }`}
              >
                {othersCount}
              </span>
            </button>

            {donorProfile && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic();
                  setFilterTab("matching");
                }}
                className={`shrink-0 h-10 px-4 rounded-full text-xs sm:text-sm font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                  filterTab === "matching"
                    ? "bg-emerald-600 text-white shadow-md shadow-emerald-500/25"
                    : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20"
                }`}
              >
                <Heart className="w-3.5 h-3.5 fill-current" />
                <span>Matching You</span>
                <span
                  className={`text-[11px] px-1.5 py-0.5 rounded-full ${
                    filterTab === "matching"
                      ? "bg-white/25 text-white"
                      : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  }`}
                >
                  {matchingCount}
                </span>
              </button>
            )}
          </div>

          {/* Search bar & Status Filter */}
          <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
            <div className="flex-1 relative">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-10 pr-9 h-11 rounded-2xl bg-background/80 border-border/80 text-sm"
                placeholder="Search patient, blood group (O+), or hospital…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-muted hover:bg-muted-foreground/20 flex items-center justify-center text-muted-foreground cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 sm:w-auto">
              <Select value={filterStatus} onValueChange={setFilterStatus}>
                <SelectTrigger className="w-full sm:w-[165px] h-11 rounded-2xl bg-background/80 border-border/80 text-sm font-medium">
                  <div className="flex items-center gap-2">
                    <Filter className="w-4 h-4 text-primary shrink-0" />
                    <SelectValue placeholder="Status" />
                  </div>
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
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="glass-card rounded-3xl p-5 space-y-4 animate-pulse border border-border/60"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="w-14 h-14 rounded-2xl bg-muted shrink-0" />
                    <div className="space-y-2 flex-1">
                      <div className="h-4 bg-muted rounded-full w-2/3" />
                      <div className="h-3 bg-muted rounded-full w-1/2" />
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <div className="h-6 bg-muted rounded-full w-20" />
                    <div className="h-6 bg-muted rounded-full w-16" />
                  </div>
                  <div className="h-12 bg-muted rounded-2xl w-full" />
                </div>
              ))}
            </div>
          ) : filteredRequests.length === 0 ? (
            <div className="glass-card rounded-3xl p-10 sm:p-14 text-center text-muted-foreground space-y-4 border border-dashed border-border">
              <div className="w-16 h-16 rounded-3xl bg-primary/10 text-primary flex items-center justify-center mx-auto">
                <Droplet className="w-8 h-8" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-xl font-extrabold text-foreground">No blood requests found</h3>
                <p className="text-sm max-w-sm mx-auto">
                  {filterTab === "matching"
                    ? "No open blood requests currently match your blood group."
                    : filterTab === "others"
                      ? "No blood requests from other users right now."
                      : "Need urgent blood for yourself or a family member? Create a request to alert eligible donors instantly."}
                </p>
              </div>
              <Button
                onClick={() => {
                  triggerHaptic();
                  setOpenModal(true);
                }}
                className="gradient-hero text-white shadow-glow h-12 px-6 rounded-2xl font-bold"
              >
                <Plus className="w-5 h-5 mr-2" /> Create Request Now
              </Button>
            </div>
          ) : filterTab === "all" ? (
            <>
              {/* Own Requests Section */}
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                      <UserCheck className="w-4.5 h-4.5" />
                    </div>
                    <div>
                      <h2 className="text-lg sm:text-xl font-extrabold text-foreground leading-tight">
                        My Blood Requests
                      </h2>
                      <p className="text-xs text-muted-foreground">
                        Manage status, run AI match & notify donors
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-extrabold px-3 py-1.5 rounded-full bg-primary/10 text-primary shrink-0">
                    {myFilteredRequests.length}
                  </span>
                </div>

                {myFilteredRequests.length === 0 ? (
                  <div className="glass-card rounded-3xl p-7 text-center text-sm text-muted-foreground border border-dashed border-border">
                    You haven&apos;t created any active blood requests yet.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                    {myFilteredRequests.map((req) => (
                      <RequestCard key={req.id} request={req} donorProfile={donorProfile} isOwner />
                    ))}
                  </div>
                )}
              </div>

              {/* Others' Requests Section */}
              <div className="space-y-4 pt-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center shrink-0">
                      <Users className="w-4.5 h-4.5" />
                    </div>
                    <div>
                      <h2 className="text-lg sm:text-xl font-extrabold text-foreground leading-tight">
                        Others&apos; Blood Requests
                      </h2>
                      <p className="text-xs text-muted-foreground">
                        View live OpenStreetMap directions & contact directly
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-extrabold px-3 py-1.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 shrink-0">
                    {othersFilteredRequests.length}
                  </span>
                </div>

                {othersFilteredRequests.length === 0 ? (
                  <div className="glass-card rounded-3xl p-7 text-center text-sm text-muted-foreground border border-dashed border-border">
                    No active blood requests from other users right now.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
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
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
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

      {/* Create Request Modal (Bottom-sheet style on mobile!) */}
      {openModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4 overflow-y-auto"
          onClick={() => setOpenModal(false)}
        >
          <div
            className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-background p-5 sm:p-6 shadow-2xl space-y-5 sm:my-8 max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Mobile drag handle */}
            <div className="w-12 h-1.5 rounded-full bg-muted mx-auto sm:hidden -mt-1" />
            <div className="flex items-center justify-between border-b pb-3">
              <h2 className="text-lg sm:text-xl font-extrabold flex items-center gap-2 text-primary">
                <Droplet className="w-5 h-5 sm:w-6 sm:h-6 fill-primary" /> Create Blood Request
              </h2>
              <button
                type="button"
                onClick={() => setOpenModal(false)}
                aria-label="Close modal"
                className="w-8 h-8 rounded-full bg-muted hover:bg-muted-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="w-4 h-4" />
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
    !isOwner &&
    request.status === "open" &&
    isBloodCompatible(donorProfile.blood_group, request.blood_group);

  const urgencyBar: Record<string, string> = {
    critical: "from-red-600 via-rose-500 to-red-600",
    high: "from-orange-500 via-amber-500 to-orange-500",
    normal: "from-blue-500 via-sky-500 to-blue-500",
    low: "from-slate-400 via-slate-300 to-slate-400",
  };

  const urgencyColors: Record<string, string> = {
    critical: "bg-red-600 text-white font-extrabold shadow-sm shadow-red-500/30",
    high: "bg-orange-500/15 text-orange-700 dark:text-orange-300 border border-orange-500/30 font-bold",
    normal: "bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-500/30 font-bold",
    low: "bg-muted text-muted-foreground font-semibold",
  };

  const statusColors: Record<string, string> = {
    open: "border-emerald-500/35 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10",
    matched: "border-blue-500/35 text-blue-700 dark:text-blue-300 bg-blue-500/10",
    fulfilled: "border-purple-500/35 text-purple-700 dark:text-purple-300 bg-purple-500/10",
    cancelled: "border-border text-muted-foreground bg-muted/60",
    expired: "border-red-400/40 text-red-600 bg-red-500/10",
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
    <div className="group glass-card rounded-3xl overflow-hidden border border-border/70 hover:border-primary/35 shadow-sm hover:shadow-xl hover:shadow-primary/10 transition-all duration-200 flex flex-col justify-between bg-background/90">
      {/* Colored top urgency bar */}
      <div
        className={`h-1.5 w-full bg-gradient-to-r ${urgencyBar[request.urgency] || urgencyBar.normal}`}
      />

      <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between space-y-4">
        <div className="space-y-3.5">
          {/* Compatible Donor or Owner ribbon */}
          {isCompatibleDonor ? (
            <div className="inline-flex items-center gap-1.5 bg-gradient-to-r from-emerald-600 to-teal-500 text-white text-[11px] font-extrabold px-3 py-1 rounded-full shadow-sm">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              Compatible Match · You Can Donate!
            </div>
          ) : isOwner ? (
            <div className="inline-flex items-center gap-1.5 bg-primary/10 text-primary border border-primary/20 text-[11px] font-extrabold px-3 py-1 rounded-full">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              Your Request
            </div>
          ) : null}

          {/* Patient header + prominent Blood Group badge */}
          <div className="flex items-start gap-3.5">
            <div className="w-14 h-14 rounded-2xl gradient-hero text-white flex flex-col items-center justify-center shadow-lg shadow-red-500/25 shrink-0 group-hover:scale-105 transition-transform">
              <span className="text-lg font-extrabold leading-none tracking-tight">
                {request.blood_group}
              </span>
              <span className="text-[9px] uppercase font-bold text-white/85 tracking-wider mt-0.5">
                {request.units_needed} {request.units_needed === 1 ? "unit" : "units"}
              </span>
            </div>

            <div className="min-w-0 flex-1">
              <h3 className="font-extrabold text-base sm:text-lg text-foreground leading-snug break-words">
                {request.patient_name || "Emergency Patient"}
              </h3>
              <div className="text-xs text-muted-foreground flex items-center gap-1 mt-1">
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span>Posted {createdLabel}</span>
              </div>
            </div>
          </div>

          {/* Badges row */}
          <div className="flex flex-wrap gap-1.5">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] uppercase tracking-wide ${urgencyColors[request.urgency] || urgencyColors.normal}`}
            >
              {request.urgency === "critical" && (
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
              )}
              {request.urgency}
            </span>
            <span
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wide border ${statusColors[request.status] || statusColors.open}`}
            >
              {request.status}
            </span>
          </div>

          {request.reason && (
            <p className="text-xs sm:text-sm text-muted-foreground line-clamp-2 leading-relaxed">
              {request.reason}
            </p>
          )}

          {/* Soft info strip: Location & Deadline */}
          <div className="rounded-2xl bg-muted/50 border border-border/50 px-3 py-2.5 space-y-1.5 text-xs">
            <div className="flex items-center gap-2 text-muted-foreground">
              <MapPin className="w-3.5 h-3.5 text-primary shrink-0" />
              <span className="truncate font-medium">
                {hasCoords
                  ? `${request.latitude.toFixed(3)}, ${request.longitude.toFixed(3)}`
                  : "Location pending"}
              </span>
            </div>
            {neededByLabel && (
              <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400 font-semibold">
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Needed by {neededByLabel}</span>
              </div>
            )}
          </div>
        </div>

        {/* BIG Attractive Touch-Friendly Action Buttons */}
        <div className="flex flex-col gap-2.5 pt-2">
          <Button
            asChild
            className={`w-full h-12 rounded-2xl text-sm sm:text-base font-extrabold tracking-tight transition-all active:scale-[0.98] cursor-pointer ${
              isOwner
                ? "gradient-hero text-white shadow-lg shadow-red-500/25 hover:opacity-95"
                : "bg-primary/10 hover:bg-primary/15 text-primary border border-primary/25 shadow-sm"
            }`}
          >
            <Link to={`/requests/${request.id}`}>
              {isOwner ? (
                <>
                  <Sparkles className="w-4 h-4 mr-2" />
                  View Details &amp; Matches
                  <ArrowRight className="w-4 h-4 ml-1.5" />
                </>
              ) : (
                <>
                  <Navigation className="w-4 h-4 mr-2" />
                  View Map &amp; Contact
                  <ArrowRight className="w-4 h-4 ml-1.5" />
                </>
              )}
            </Link>
          </Button>

          {isCompatibleDonor && donorProfile && offerUrl !== "#" && (
            <Button
              asChild
              className="w-full h-12 rounded-2xl text-sm sm:text-base font-extrabold tracking-tight bg-[#25D366] hover:bg-[#1fb858] text-white shadow-lg shadow-emerald-500/25 active:scale-[0.98] transition-all"
            >
              <a href={offerUrl} target="_blank" rel="noreferrer">
                <MessageCircle className="w-5 h-5 mr-2 fill-white/20" />
                Offer Donation on WhatsApp
              </a>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
