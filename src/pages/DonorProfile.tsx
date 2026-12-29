import { Link, useParams } from "react-router-dom";
import { useEffect, useState, lazy, Suspense } from "react";
import {
  ArrowLeft,
  MessageCircle,
  MapPin,
  Clock,
  Calendar,
  Phone,
  Loader2,
  Navigation,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import type { Donor } from "@/lib/donors";
import { buildWhatsAppUrl, formatDistance, haversineKm } from "@/lib/distance";
import { getCurrentCoordinates } from "@/lib/device";
import Navbar from "@/components/Navbar";

const MapView = lazy(() => import("@/components/MapView"));

export default function DonorProfile() {
  const { id } = useParams<{ id: string }>();
  const [donor, setDonor] = useState<Donor | null>(null);
  const [center, setCenter] = useState<{ lat: number; lng: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [route, setRoute] = useState<Array<[number, number]> | null>(null);
  const [routeInfo, setRouteInfo] = useState<{ km: number; min: number } | null>(null);
  const [routing, setRouting] = useState(false);
  const [imgBroken, setImgBroken] = useState(false);

  useEffect(() => {
    document.title = "Donor profile · BloodMap AI";
    setImgBroken(false);
    if (!id) {
      setLoading(false);
      setDonor(null);
      return;
    }
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        let row: Donor | null = null;

        // 1. Try RPC function
        const { data, error } = await supabase.rpc("get_donor_detail", { _donor_id: id });
        if (!error && data) {
          row = (Array.isArray(data) ? data[0] : data) as Donor | null;
        }

        // 2. Direct database query fallback if RPC returns null/error
        if (!row) {
          const { data: dData } = await supabase
            .from("donors")
            .select("*")
            .eq("id", id)
            .maybeSingle();
          if (dData) row = dData as Donor;
        }

        if (row) {
          if (!row.avatar_url && row.user_id) {
            try {
              const { data: prof } = await supabase
                .from("profiles")
                .select("avatar_url")
                .eq("id", row.user_id)
                .maybeSingle();
              if (prof?.avatar_url) {
                row.avatar_url = prof.avatar_url;
              }
            } catch {
              // ignore profile lookup error
            }
          }
          if (!cancelled) setDonor({ ...row });
        } else if (!cancelled) {
          setDonor(null);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          toast.error(err instanceof Error ? err.message : "Failed to load donor profile.");
          setDonor(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    getCurrentCoordinates()
      .then((coords) => {
        if (!cancelled) setCenter(coords);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loading)
    return (
      <div className="min-h-screen flex flex-col bg-[var(--gradient-soft)]">
        <Navbar />
        <div className="flex-1 grid place-items-center">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
        </div>
      </div>
    );
  if (!donor)
    return (
      <div className="min-h-screen flex flex-col bg-[var(--gradient-soft)]">
        <Navbar />
        <div className="flex-1 grid place-items-center p-6">
          <div className="glass-card rounded-2xl p-8 text-center space-y-4 max-w-sm w-full">
            <p className="text-muted-foreground font-medium">Donor not found.</p>
            <Button asChild variant="outline">
              <Link to="/home">
                <ArrowLeft className="w-4 h-4 mr-1" /> Back to map
              </Link>
            </Button>
          </div>
        </div>
      </div>
    );

  const hasValidCoords = Number.isFinite(donor.latitude) && Number.isFinite(donor.longitude);
  const distance =
    center && hasValidCoords
      ? haversineKm(center, { lat: donor.latitude, lng: donor.longitude })
      : null;
  const waMsg = `Hello,\n\nI found your profile on BloodMap AI.\nI urgently need ${donor.blood_group} blood.\n\nCan you please help me?`;
  const waUrl = buildWhatsAppUrl(donor.whatsapp_number, waMsg);

  async function showDirections() {
    if (!donor) return;
    if (route) {
      setRoute(null);
      setRouteInfo(null);
      return;
    }
    if (!center) {
      toast.error("Enable location to show directions");
      return;
    }
    if (!Number.isFinite(donor.latitude) || !Number.isFinite(donor.longitude)) {
      toast.error("Donor coordinates are unavailable.");
      return;
    }
    setRouting(true);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${center.lng},${center.lat};${donor.longitude},${donor.latitude}?overview=full&geometries=geojson`;
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new Error("Could not calculate driving directions");
      const json = await res.json();
      const r = json?.routes?.[0];
      if (!r || !Array.isArray(r?.geometry?.coordinates)) throw new Error("No route found");
      const coords: Array<[number, number]> = r.geometry.coordinates.map((c: [number, number]) => [
        c[1],
        c[0],
      ]);
      setRoute(coords);
      setRouteInfo({ km: r.distance / 1000, min: r.duration / 60 });
    } catch (e: unknown) {
      const err = e as Error;
      if (err?.name === "AbortError") {
        toast.error("Directions request timed out. Please try again.");
      } else if (
        err?.message?.includes("Failed to fetch") ||
        err?.message?.includes("NetworkError")
      ) {
        toast.error("Unable to reach directions service. Please check your internet connection.");
      } else {
        toast.error(err?.message || "Could not fetch directions");
      }
    } finally {
      clearTimeout(timeoutId);
      setRouting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--gradient-soft)] flex flex-col">
      <Navbar />

      <main className="max-w-5xl mx-auto px-4 py-6 sm:py-8 space-y-4 flex-1 w-full">
        <div>
          <Button asChild variant="ghost" size="sm">
            <Link to="/home">
              <ArrowLeft className="w-4 h-4 mr-1" /> Back to map
            </Link>
          </Button>
        </div>

        <div className="grid lg:grid-cols-[1fr_1.2fr] gap-6">
          <section className="glass-card rounded-2xl p-6 md:p-8">
            <div className="flex items-center gap-4">
              <div className="relative shrink-0">
                {donor.avatar_url && !imgBroken ? (
                  <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl overflow-hidden border-2 border-primary/30 shadow-lg relative">
                    <img
                      src={donor.avatar_url}
                      alt={donor.full_name}
                      onError={() => setImgBroken(true)}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute bottom-0 inset-x-0 bg-primary/90 text-white text-[10px] sm:text-xs font-black text-center py-0.5">
                      {donor.blood_group}
                    </div>
                  </div>
                ) : (
                  <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl gradient-hero flex items-center justify-center text-primary-foreground text-2xl font-bold shadow-glow">
                    {donor.blood_group}
                  </div>
                )}
              </div>
              <div>
                <h1 className="text-xl sm:text-3xl font-bold">{donor.full_name}</h1>
                <div className="text-xs sm:text-sm text-muted-foreground mt-1">
                  {distance != null ? `${formatDistance(distance)} away` : "Distance unknown"}
                </div>
              </div>
            </div>

            <div className="mt-8 space-y-4">
              <Row
                icon={<Phone className="w-4 h-4" />}
                label="WhatsApp"
                value={donor.whatsapp_number}
              />
              <Row
                icon={<Calendar className="w-4 h-4" />}
                label="Available days"
                value={(donor.available_days || []).join(", ") || "—"}
              />
              <Row
                icon={<Clock className="w-4 h-4" />}
                label="Available hours"
                value={`${donor.start_time || "—"} – ${donor.end_time || "—"}`}
              />
              {donor.address && (
                <Row
                  icon={<MapPin className="w-4 h-4 text-primary" />}
                  label="Address"
                  value={donor.address}
                />
              )}
              <Row
                icon={<MapPin className="w-4 h-4" />}
                label="Coordinates"
                value={
                  hasValidCoords
                    ? `${donor.latitude.toFixed(4)}, ${donor.longitude.toFixed(4)}`
                    : "Unavailable"
                }
              />
            </div>

            <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-3">
              {waUrl === "#" ? (
                <Button
                  size="lg"
                  variant="secondary"
                  onClick={() => toast.error("This donor has no valid WhatsApp number.")}
                >
                  <MessageCircle className="w-5 h-5 mr-2" /> Send WhatsApp Request
                </Button>
              ) : (
                <Button asChild size="lg" className="shadow-glow">
                  <a href={waUrl} target="_blank" rel="noreferrer">
                    <MessageCircle className="w-5 h-5 mr-2" /> Send WhatsApp Request
                  </a>
                </Button>
              )}
              <Button
                size="lg"
                variant={route ? "secondary" : "outline"}
                onClick={showDirections}
                disabled={routing}
              >
                {routing ? (
                  <>
                    <Loader2 className="w-5 h-5 mr-2 animate-spin" /> Finding route…
                  </>
                ) : route ? (
                  <>
                    <X className="w-5 h-5 mr-2" /> Hide directions
                  </>
                ) : (
                  <>
                    <Navigation className="w-5 h-5 mr-2" /> Directions
                  </>
                )}
              </Button>
            </div>
            {routeInfo && (
              <div className="mt-3 text-xs sm:text-sm text-muted-foreground text-center">
                Route:{" "}
                <span className="font-semibold text-foreground">{routeInfo.km.toFixed(1)} km</span>{" "}
                ·{" "}
                <span className="font-semibold text-foreground">
                  {Math.round(routeInfo.min)} min
                </span>{" "}
                by car
              </div>
            )}
          </section>

          <section className="glass-card rounded-2xl overflow-hidden h-[340px] sm:h-[460px] relative z-0 isolate shadow-md">
            <Suspense
              fallback={
                <div className="absolute inset-0 grid place-items-center">
                  <Loader2 className="w-5 h-5 animate-spin text-primary" />
                </div>
              }
            >
              <MapView center={center} donors={[donor]} route={route} />
            </Suspense>
          </section>
        </div>
      </main>
    </div>
  );
}

function Row({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="flex items-start gap-3 rounded-xl bg-muted/40 p-3">
      <div className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
        {icon}
      </div>
      <div className="min-w-0">
        <div className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">
          {label}
        </div>
        <div className="font-medium text-sm break-words mt-0.5">{value}</div>
      </div>
    </div>
  );
}
