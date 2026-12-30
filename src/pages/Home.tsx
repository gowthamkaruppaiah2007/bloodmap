import { Link, useNavigate } from "react-router-dom";
import { useEffect, useMemo, useState, lazy, Suspense } from "react";
import {
  Droplet,
  Search,
  MapPin,
  MessageCircle,
  Loader2,
  AlertCircle,
  Filter,
  Heart,
  ArrowRight,
  BellRing,
  CheckCircle2,
  Clock,
  Lock,
  Phone,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { BLOOD_GROUPS, type Donor } from "@/lib/donors";
import { buildWhatsAppUrl, formatDistance, haversineKm } from "@/lib/distance";
import { isBloodCompatible } from "@/lib/ml.functions";
import { getCurrentCoordinates, triggerHaptic, triggerMatchSuccessVibration } from "@/lib/device";
import { isRequestExpired } from "@/lib/requests";
import {
  DONOR_ALERTS_CHANGED_EVENT,
  NEARBY_RADIUS_KM,
  sendDonorAlert,
  type DonorAlert,
} from "@/lib/donor-alerts";
import type { BloodRequest } from "./BloodRequests";
import Navbar from "@/components/Navbar";

const MapView = lazy(() => import("@/components/MapView"));

export default function Home() {
  const navigate = useNavigate();
  const [center, setCenter] = useState<{ lat: number; lng: number } | null>(null);
  const [donors, setDonors] = useState<Donor[]>([]);
  const [matchingRequests, setMatchingRequests] = useState<BloodRequest[]>([]);
  const [donorProfile, setDonorProfile] = useState<Donor | null>(null);
  const [loading, setLoading] = useState(true);
  const [locating, setLocating] = useState(false);
  const [query, setQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState<string>("all");
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [currentUserName, setCurrentUserName] = useState<string>("Someone nearby");
  const [alertsByDonor, setAlertsByDonor] = useState<Record<string, DonorAlert>>({});
  const [notifyingDonorId, setNotifyingDonorId] = useState<string | null>(null);

  useEffect(() => {
    document.title = "Find donors near you · BloodMap AI";
    let cancelled = false;
    (async () => {
      try {
        const { data: u } = await supabase.auth.getUser();
        if (!u.user || cancelled) return;
        setCurrentUserId(u.user.id);
        const { data: p } = await supabase
          .from("profiles")
          .select("user_type, full_name")
          .eq("id", u.user.id)
          .maybeSingle();

        if (cancelled) return;
        if (p?.full_name) {
          setCurrentUserName(p.full_name);
        } else if (u.user.user_metadata?.full_name) {
          setCurrentUserName(String(u.user.user_metadata.full_name));
        } else if (u.user.email) {
          setCurrentUserName(u.user.email.split("@")[0]);
        }
        if (!p?.user_type) {
          navigate("/onboarding");
          return;
        }

        // Check if user is a registered donor
        const { data: dData } = await supabase
          .from("donors")
          .select("*")
          .eq("user_id", u.user.id)
          .maybeSingle();

        if (dData && !cancelled) {
          const d = dData as Donor;
          setDonorProfile(d);

          // Fetch open requests matching this donor
          const { data: openReqs } = await supabase.rpc("get_open_blood_requests");
          if (openReqs && !cancelled) {
            const compatible = (openReqs as Partial<BloodRequest>[]).filter(
              (r) =>
                !isRequestExpired(r.needed_by, r.status) &&
                r.blood_group &&
                isBloodCompatible(d.blood_group, r.blood_group),
            ) as BloodRequest[];
            setMatchingRequests(compatible);
          }
        }
      } catch (err) {
        console.warn("[Home] Failed to load user context:", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  useEffect(() => {
    let cancelled = false;
    getCurrentCoordinates()
      .then((coords) => {
        if (!cancelled) setCenter(coords);
      })
      .catch(() => {
        if (!cancelled) toast.message("Enable location for nearest results");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadDonors() {
      setLoading(true);
      try {
        const { data, error } = await supabase.rpc("get_available_donors");
        if (cancelled) return;
        if (error) {
          toast.error(error.message);
          return;
        }

        let list = ((data as Donor[]) ?? []).filter(
          (d) => Number.isFinite(d.latitude) && Number.isFinite(d.longitude),
        );

        // Fetch profiles to guarantee avatar_url is attached for all donors
        try {
          const { data: profs } = await supabase.from("profiles").select("id, avatar_url");
          if (profs && profs.length > 0) {
            const avatarMap = new Map(profs.map((p) => [p.id, p.avatar_url]));
            list = list.map((d) => ({
              ...d,
              avatar_url: d.avatar_url || avatarMap.get(d.user_id) || null,
            }));
          }
        } catch {
          // ignore if profile listing is restricted by RLS
        }

        if (!cancelled) setDonors(list);
      } catch (err: unknown) {
        if (!cancelled) {
          toast.error(err instanceof Error ? err.message : "Failed to load donors.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadDonors();

    const ch = supabase.channel(
      `donors-feed-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    );
    try {
      ch.on("postgres_changes", { event: "*", schema: "public", table: "donors" }, () => {
        loadDonors();
      }).subscribe();
    } catch (err) {
      console.warn("[Home] Donors realtime skipped:", err);
    }

    return () => {
      cancelled = true;
      void supabase.removeChannel(ch);
    };
  }, []);

  // Load requester's sent donor alerts & subscribe to real-time Accept/Decline updates
  useEffect(() => {
    if (!currentUserId) {
      setAlertsByDonor({});
      return;
    }
    const uid = currentUserId;
    let cancelled = false;

    async function loadSentAlerts() {
      try {
        const { data } = await supabase
          .from("donor_alerts" as never)
          .select("*")
          .eq("requester_id", uid);
        if (cancelled || !data) return;
        const next: Record<string, DonorAlert> = {};
        (data as DonorAlert[]).forEach((a) => {
          next[a.donor_id] = a;
        });
        setAlertsByDonor(next);
      } catch {
        // ignore if table unavailable
      }
    }

    void loadSentAlerts();
    window.addEventListener(DONOR_ALERTS_CHANGED_EVENT, loadSentAlerts);

    const ch = supabase.channel(
      `donor-alerts-sent-${uid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    );
    try {
      ch.on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "donor_alerts",
          filter: `requester_id=eq.${uid}`,
        },
        (payload) => {
          void loadSentAlerts();
          if (payload.eventType === "UPDATE") {
            const updated = payload.new as Partial<DonorAlert>;
            if (updated?.status === "accepted") {
              void triggerMatchSuccessVibration();
              toast.success(
                `A ${updated.blood_group || ""} donor accepted! Their WhatsApp number is now visible.`,
              );
            }
          }
        },
      ).subscribe();
    } catch (err) {
      console.warn("[Home] Alerts realtime skipped:", err);
    }

    return () => {
      cancelled = true;
      window.removeEventListener(DONOR_ALERTS_CHANGED_EVENT, loadSentAlerts);
      void supabase.removeChannel(ch);
    };
  }, [currentUserId]);

  const enriched = useMemo(() => {
    if (!center) return [];
    const q = query.trim().toLowerCase();
    return donors
      .map((d) => {
        const dist =
          Number.isFinite(d.latitude) && Number.isFinite(d.longitude)
            ? haversineKm(center, { lat: d.latitude, lng: d.longitude })
            : undefined;
        return {
          ...d,
          distanceKm: dist != null && Number.isFinite(dist) ? dist : undefined,
        };
      })
      .filter((d) => d.distanceKm != null && d.distanceKm <= NEARBY_RADIUS_KM)
      .filter((d) => (groupFilter === "all" ? true : d.blood_group === groupFilter))
      .filter((d) =>
        q
          ? (d.full_name || "").toLowerCase().includes(q) ||
            (d.blood_group || "").toLowerCase().includes(q)
          : true,
      )
      .sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
  }, [donors, query, groupFilter, center]);

  async function handleNotifyDonor(donor: Donor) {
    if (!currentUserId) {
      toast.error("Please sign in to notify donors.");
      navigate("/auth");
      return;
    }
    if (notifyingDonorId) return;
    triggerHaptic();
    setNotifyingDonorId(donor.id);
    try {
      const res = await sendDonorAlert({
        donor,
        requesterId: currentUserId,
        requesterName: currentUserName,
      });
      if (res.error || !res.alert) {
        toast.error(res.error || "Could not send notification.");
        return;
      }
      setAlertsByDonor((prev) => ({ ...prev, [donor.id]: res.alert as DonorAlert }));
      void triggerMatchSuccessVibration();
      if (res.fcmSent > 0) {
        toast.success(
          `Alert sent to ${donor.full_name || "donor"}! WhatsApp number will unlock after they accept.`,
        );
      } else {
        toast.success(
          `Notification saved for ${donor.full_name || "donor"}. They can accept it from their Bell icon!`,
        );
      }
    } finally {
      setNotifyingDonorId(null);
    }
  }

  async function searchNearby() {
    triggerHaptic();
    setLocating(true);
    try {
      const coords = await getCurrentCoordinates();
      setCenter(coords);
      toast.success("Updated to your live location");
    } catch (err: unknown) {
      toast.error((err as Error)?.message || "Failed to retrieve location.");
    } finally {
      setLocating(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--gradient-soft)] flex flex-col">
      {/* Shared Responsive Header */}
      <Navbar />

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-6 flex-1 w-full">
        {/* Banner for Matching Blood Requests for Registered Donors */}
        {donorProfile && matchingRequests.length > 0 && (
          <section className="glass-card rounded-2xl p-5 border-l-4 border-l-emerald-500 bg-emerald-500/5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-emerald-500/20 text-emerald-700 flex items-center justify-center shrink-0">
                <Heart className="w-6 h-6 fill-emerald-600" />
              </div>
              <div>
                <h2 className="font-extrabold text-foreground text-base sm:text-lg">
                  {matchingRequests.length} Urgent Blood{" "}
                  {matchingRequests.length === 1 ? "Request" : "Requests"} Match Your Blood Group (
                  {donorProfile.blood_group})!
                </h2>
                <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
                  Patients are currently seeking blood donations that you can fulfill.
                </p>
              </div>
            </div>

            <Button
              asChild
              size="sm"
              className="bg-emerald-600 hover:bg-emerald-700 text-white shadow-glow shrink-0 w-full sm:w-auto"
            >
              <Link to="/requests">
                View & Offer Donation <ArrowRight className="w-4 h-4 ml-1" />
              </Link>
            </Button>
          </section>
        )}

        {/* Stats Section */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Stat
            label="Donors nearby"
            value={enriched.length.toString()}
            icon={<Droplet className="w-5 h-5 fill-primary text-primary" />}
          />
          <Stat
            label="Your location"
            value={center ? `${center.lat.toFixed(3)}, ${center.lng.toFixed(3)}` : "Not shared"}
            icon={<MapPin className="w-5 h-5 text-primary" />}
          />
          <Stat
            label="Closest Donor"
            value={enriched[0]?.distanceKm != null ? formatDistance(enriched[0].distanceKm) : "—"}
            icon={<AlertCircle className="w-5 h-5 text-primary" />}
          />
        </section>

        {/* Map View Container */}
        <section className="glass-card rounded-2xl overflow-hidden h-[340px] sm:h-[460px] relative z-0 isolate shadow-md">
          <Suspense
            fallback={
              <div className="absolute inset-0 grid place-items-center text-muted-foreground">
                <Loader2 className="w-6 h-6 animate-spin" />
              </div>
            }
          >
            <MapView center={center} donors={enriched} />
          </Suspense>
        </section>

        {/* Search & Filter Bar */}
        <section className="glass-card rounded-2xl p-4 md:p-5 flex flex-col md:flex-row gap-3 md:items-center">
          <div className="flex-1 relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder="Search by donor name or blood group (e.g. O+)"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <div className="flex items-center gap-2">
              <Filter className="w-4 h-4 text-muted-foreground shrink-0" />
              <Select value={groupFilter} onValueChange={setGroupFilter}>
                <SelectTrigger className="w-full sm:w-[140px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All groups</SelectItem>
                  {BLOOD_GROUPS.map((g) => (
                    <SelectItem key={g} value={g}>
                      {g}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <Button
              onClick={searchNearby}
              disabled={locating}
              className="shadow-glow font-semibold"
              size="default"
            >
              {locating ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : (
                <MapPin className="w-4 h-4 mr-2" />
              )}
              Search nearby
            </Button>
          </div>
        </section>

        {/* Donor List Grid */}
        <section>
          <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
            <div>
              <h2 className="text-xl font-bold">Available Donors</h2>
              <p className="text-xs text-muted-foreground">
                Showing donors within {NEARBY_RADIUS_KM} km · WhatsApp number unlocks after donor
                accepts
              </p>
            </div>
            <span className="text-xs font-semibold text-muted-foreground bg-muted px-3 py-1 rounded-full">
              {center ? `${enriched.length} within ${NEARBY_RADIUS_KM} km` : "Location needed"}
            </span>
          </div>

          {loading ? (
            <div className="grid place-items-center py-12 text-muted-foreground">
              <Loader2 className="w-6 h-6 animate-spin text-primary" />
            </div>
          ) : !center ? (
            <div className="glass-card rounded-2xl p-8 sm:p-10 text-center text-muted-foreground space-y-4">
              <MapPin className="w-10 h-10 text-primary/50 mx-auto" />
              <div className="space-y-1">
                <p className="font-bold text-foreground">Enable location to find nearby donors</p>
                <p className="text-sm max-w-md mx-auto">
                  Only available donors within a {NEARBY_RADIUS_KM} km radius of your live location
                  are shown here.
                </p>
              </div>
              <Button onClick={searchNearby} disabled={locating} className="shadow-glow font-bold">
                {locating ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <MapPin className="w-4 h-4 mr-2" />
                )}
                Enable Live Location
              </Button>
            </div>
          ) : enriched.length === 0 ? (
            <div className="glass-card rounded-2xl p-10 text-center text-muted-foreground">
              No available donors found within {NEARBY_RADIUS_KM} km matching your search.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {enriched.map((d) => (
                <DonorCard
                  key={d.id}
                  donor={d}
                  isSelf={Boolean(currentUserId && d.user_id === currentUserId)}
                  alert={alertsByDonor[d.id] || null}
                  notifying={notifyingDonorId === d.id}
                  onNotify={() => handleNotifyDonor(d)}
                />
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

function Stat({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return (
    <div className="glass-card rounded-2xl p-4 sm:p-5 flex items-center gap-4 min-w-0">
      <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">
          {label}
        </div>
        <div className="text-base sm:text-lg font-bold mt-0.5 truncate">{value}</div>
      </div>
    </div>
  );
}

function DonorCard({
  donor,
  isSelf,
  alert,
  notifying,
  onNotify,
}: {
  donor: Donor & { distanceKm?: number };
  isSelf: boolean;
  alert: DonorAlert | null;
  notifying: boolean;
  onNotify: () => void;
}) {
  const [imgBroken, setImgBroken] = useState(false);
  const safeName = donor.full_name || "Donor";
  const isAccepted = alert?.status === "accepted";
  const isPending = alert?.status === "pending";
  const isDeclined = alert?.status === "declined";
  const canSeeWhatsApp = isSelf || isAccepted;

  const waUrl = canSeeWhatsApp
    ? buildWhatsAppUrl(
        donor.whatsapp_number,
        `Hello,\n\nI found your profile on BloodMap AI.\nI urgently need ${donor.blood_group} blood.\n\nCan you please help?`,
      )
    : "#";
  const initials =
    safeName
      .split(" ")
      .filter(Boolean)
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "DR";

  return (
    <div className="glass-card rounded-2xl p-5 hover:shadow-glow transition-all hover:-translate-y-1 flex flex-col justify-between space-y-4 border border-white/20">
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
              <div className="font-bold text-lg leading-snug break-words flex items-center gap-1.5 flex-wrap">
                <span>{safeName}</span>
                {isSelf && (
                  <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-primary/10 text-primary">
                    You
                  </span>
                )}
              </div>
              <div className="text-xs sm:text-sm text-muted-foreground">
                {donor.distanceKm != null
                  ? `${formatDistance(donor.distanceKm)} away`
                  : "Distance unknown"}
              </div>
            </div>
          </div>
          <span className="px-3 py-1 rounded-full bg-primary text-primary-foreground font-bold text-sm shadow-glow shrink-0">
            {donor.blood_group}
          </span>
        </div>

        {/* Privacy / Acceptance status */}
        {!isSelf && (
          <div className="mt-3">
            {isAccepted ? (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300 font-semibold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  Accepted ·{" "}
                  <span className="font-bold inline-flex items-center gap-1">
                    <Phone className="w-3 h-3" />
                    {donor.whatsapp_number || "No number"}
                  </span>
                </span>
              </div>
            ) : isPending ? (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2 flex items-center gap-2 text-xs text-amber-700 dark:text-amber-300 font-semibold">
                <Clock className="w-4 h-4 shrink-0" />
                <span>Waiting for donor to accept</span>
              </div>
            ) : isDeclined ? (
              <div className="rounded-xl bg-muted px-3 py-2 flex items-center gap-2 text-xs text-muted-foreground font-medium">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>Request declined · Number hidden</span>
              </div>
            ) : (
              <div className="rounded-xl bg-muted/60 px-3 py-2 flex items-center gap-2 text-xs text-muted-foreground">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>WhatsApp number unlocks after donor accepts</span>
              </div>
            )}
          </div>
        )}

        <div className="mt-3 text-xs sm:text-sm text-muted-foreground space-y-1">
          <div>
            <span className="font-medium text-foreground">Available Days:</span>{" "}
            {(donor.available_days || []).map((d) => String(d).slice(0, 3)).join(", ") || "—"}
          </div>
          <div>
            <span className="font-medium text-foreground">Hours:</span> {donor.start_time || "—"} –{" "}
            {donor.end_time || "—"}
          </div>
        </div>
      </div>

      <div className="pt-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <Button asChild variant="outline" className="h-11 rounded-xl font-semibold">
          <Link to={`/donors/${donor.id}`}>View details</Link>
        </Button>

        {isSelf ? (
          <Button asChild variant="secondary" className="h-11 rounded-xl font-semibold">
            <Link to="/profile">Edit Profile</Link>
          </Button>
        ) : isAccepted ? (
          waUrl === "#" ? (
            <Button
              className="h-11 rounded-xl font-bold"
              variant="secondary"
              onClick={() => toast.error("This donor has no valid WhatsApp number.")}
            >
              <MessageCircle className="w-4 h-4 mr-1.5" /> WhatsApp
            </Button>
          ) : (
            <Button
              asChild
              className="h-11 rounded-xl font-bold bg-[#25D366] hover:bg-[#1fb858] text-white shadow-md shadow-emerald-500/25"
            >
              <a href={waUrl} target="_blank" rel="noreferrer">
                <MessageCircle className="w-4 h-4 mr-1.5 fill-white/20" /> WhatsApp
              </a>
            </Button>
          )
        ) : (
          <Button
            type="button"
            disabled={notifying}
            onClick={onNotify}
            className={`h-11 rounded-xl font-bold cursor-pointer active:scale-[0.98] transition-all ${
              isPending
                ? "bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 border border-amber-500/35"
                : "gradient-hero text-white shadow-glow"
            }`}
          >
            {notifying ? (
              <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
            ) : (
              <BellRing className="w-4 h-4 mr-1.5" />
            )}
            {isPending ? "Resend Alert" : isDeclined ? "Notify Again" : "Notify"}
          </Button>
        )}
      </div>
    </div>
  );
}
