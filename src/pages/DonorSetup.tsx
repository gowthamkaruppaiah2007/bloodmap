import { useNavigate } from "react-router-dom";
import { useEffect, useState } from "react";
import { MapPin, Loader2, Check } from "lucide-react";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { getCurrentCoordinates, triggerHaptic } from "@/lib/device";
import Navbar from "@/components/Navbar";

const GROUPS = ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"] as const;
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export default function DonorSetup() {
  const navigate = useNavigate();
  const [bloodGroup, setBloodGroup] = useState<string>("");
  const [whatsapp, setWhatsapp] = useState("");
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locLoading, setLocLoading] = useState(false);
  const [days, setDays] = useState<string[]>([]);
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("18:00");
  const [available, setAvailable] = useState(true);
  const [address, setAddress] = useState("");
  const [emergency, setEmergency] = useState("");
  const [saving, setSaving] = useState(false);
  const [showManualCoords, setShowManualCoords] = useState(false);
  const [manualLat, setManualLat] = useState("");
  const [manualLng, setManualLng] = useState("");

  const allDaysSelected = days.length === DAYS.length;

  useEffect(() => {
    document.title = "Register as donor · BloodMap AI";
    let cancelled = false;
    (async () => {
      try {
        const { data: u } = await supabase.auth.getUser();
        if (!u.user || cancelled) return;
        const [{ data: existing }, { data: prof }] = await Promise.all([
          supabase.from("donors").select("*").eq("user_id", u.user.id).maybeSingle(),
          supabase.from("profiles").select("phone, address").eq("id", u.user.id).maybeSingle(),
        ]);
        if (cancelled) return;
        if (existing) {
          setBloodGroup(existing.blood_group || "");
          setWhatsapp(existing.whatsapp_number || "");
          if (Number.isFinite(existing.latitude) && Number.isFinite(existing.longitude)) {
            setCoords({ lat: existing.latitude, lng: existing.longitude });
          }
          setDays(existing.available_days || []);
          setStartTime(existing.start_time || "09:00");
          setEndTime(existing.end_time || "18:00");
          setAvailable(existing.is_available);
          setAddress(existing.address || prof?.address || "");
          setEmergency(existing.emergency_contact || "");
        } else if (prof) {
          if (prof.phone) setWhatsapp(prof.phone);
          if (prof.address) setAddress(prof.address);
        }
      } catch (err) {
        console.warn("[DonorSetup] Could not prefill donor form:", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function toggleDay(d: string) {
    setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));
  }

  function toggleAllDays() {
    if (allDaysSelected) {
      setDays([]);
    } else {
      setDays([...DAYS]);
    }
  }

  async function fetchLocation() {
    triggerHaptic();
    setLocLoading(true);
    try {
      const pos = await getCurrentCoordinates();
      const lat = pos.lat;
      const lng = pos.lng;
      setCoords({ lat, lng });
      setManualLat(lat.toFixed(5));
      setManualLng(lng.toFixed(5));
      setShowManualCoords(false);
      toast.success("Location captured");

      // Reverse lookup address with timeout
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`,
          { signal: controller.signal },
        );
        if (res.ok) {
          const data = await res.json();
          if (data?.display_name && !address) {
            setAddress(data.display_name);
          }
        }
      } catch {
        // ignore reverse-geocoding error
      } finally {
        clearTimeout(timeoutId);
      }
    } catch (err: unknown) {
      toast.error((err as Error)?.message || "Location denied");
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

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanWa = whatsapp.trim();
    const waDigits = cleanWa.replace(/\D/g, "");
    if (!bloodGroup) return toast.error("Pick a blood group");
    if (waDigits.length < 7) return toast.error("Enter a valid WhatsApp phone number");
    if (!coords) return toast.error("Share your live location first (or enter coordinates)");
    if (days.length === 0) return toast.error("Pick at least one available day");
    if (!startTime || !endTime) return toast.error("Set your available hours");

    setSaving(true);
    try {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) {
        toast.error("User session not found. Please sign in again.");
        navigate("/auth");
        return;
      }
      const { data: profile } = await supabase
        .from("profiles")
        .select("full_name, phone, address")
        .eq("id", u.user.id)
        .maybeSingle();

      const fullName =
        profile?.full_name?.trim() ||
        (u.user.user_metadata?.full_name as string) ||
        (u.user.user_metadata?.name as string) ||
        u.user.email?.split("@")[0] ||
        "Donor";

      const userPhone = cleanWa || profile?.phone || (u.user.user_metadata?.phone as string) || "";

      // 1. Guarantee profile row exists with user_type set to 'donor' via UPSERT
      const { error: profileErr } = await supabase.from("profiles").upsert(
        {
          id: u.user.id,
          full_name: fullName,
          phone: userPhone,
          email: u.user.email ?? "",
          user_type: "donor",
          address: address.trim() || profile?.address || null,
        },
        { onConflict: "id" },
      );

      if (profileErr) {
        toast.error(profileErr.message);
        return;
      }

      // 2. Upsert donor record
      const { error: donorErr } = await supabase.from("donors").upsert(
        {
          user_id: u.user.id,
          full_name: fullName,
          blood_group: bloodGroup,
          whatsapp_number: cleanWa,
          latitude: coords.lat,
          longitude: coords.lng,
          address: address.trim() || null,
          available_days: days,
          start_time: startTime,
          end_time: endTime,
          is_available: available,
          emergency_contact: emergency.trim() || null,
        },
        { onConflict: "user_id" },
      );

      if (donorErr) {
        toast.error(donorErr.message);
        return;
      }

      toast.success("You're now a registered donor!");
      navigate("/home");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to save donor registration.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--gradient-soft)] flex flex-col">
      <Navbar />

      <main className="max-w-2xl mx-auto px-4 py-8 flex-1 w-full">
        <h1 className="text-2xl sm:text-4xl font-bold">Donor registration</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Tell us how and when people can reach you.
        </p>

        <form onSubmit={onSubmit} className="glass-card rounded-2xl p-6 md:p-8 mt-6 space-y-6">
          <div className="grid md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Blood group</Label>
              <Select value={bloodGroup} onValueChange={setBloodGroup}>
                <SelectTrigger>
                  <SelectValue placeholder="Select group" />
                </SelectTrigger>
                <SelectContent>
                  {GROUPS.map((g) => (
                    <SelectItem key={g} value={g}>
                      {g}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="wa">WhatsApp number</Label>
              <Input
                id="wa"
                type="tel"
                required
                placeholder="+1 555 000 0000"
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="donor-addr">Residential Address</Label>
            <Input
              id="donor-addr"
              placeholder="Street, City, Landmark, Pincode (e.g. 12 Main St, Chennai)"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label>Live location</Label>
            <button
              type="button"
              disabled={locLoading}
              onClick={fetchLocation}
              className="w-full rounded-xl border border-dashed border-primary/30 bg-primary/5 p-4 flex items-center gap-3 hover:bg-primary/10 transition text-left disabled:opacity-60"
            >
              <div className="w-10 h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                {locLoading ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : coords ? (
                  <Check className="w-5 h-5" />
                ) : (
                  <MapPin className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0">
                <div className="font-medium text-sm">
                  {coords ? "Location captured" : "Share GPS location"}
                </div>
                <div className="text-xs text-muted-foreground truncate">
                  {coords
                    ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`
                    : "Tap to allow location access"}
                </div>
              </div>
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
                  placeholder="Latitude (e.g. 13.0827)"
                  value={manualLat}
                  onChange={(e) => setManualLat(e.target.value)}
                />
                <Input
                  type="number"
                  step="any"
                  placeholder="Longitude (e.g. 80.2707)"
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
            <div className="flex items-center justify-between">
              <Label>Available days</Label>
              <button
                type="button"
                onClick={toggleAllDays}
                className="text-xs font-semibold text-primary hover:underline"
              >
                {allDaysSelected ? "Deselect all" : "Select all"}
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <label
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 cursor-pointer transition font-semibold ${
                  allDaysSelected
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-border hover:bg-muted"
                }`}
              >
                <Checkbox checked={allDaysSelected} onCheckedChange={toggleAllDays} />
                <span className="text-sm">All Days</span>
              </label>
              {DAYS.map((d) => (
                <label
                  key={d}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 cursor-pointer transition ${
                    days.includes(d)
                      ? "border-primary bg-primary/5"
                      : "border-border hover:bg-muted"
                  }`}
                >
                  <Checkbox checked={days.includes(d)} onCheckedChange={() => toggleDay(d)} />
                  <span className="text-sm">{d.slice(0, 3)}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="st">Start time</Label>
              <Input
                id="st"
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="et">End time</Label>
              <Input
                id="et"
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl bg-muted/50 p-4">
            <div>
              <div className="font-medium text-sm">Currently available</div>
              <div className="text-xs text-muted-foreground">Pause to hide from search.</div>
            </div>
            <Switch checked={available} onCheckedChange={setAvailable} />
          </div>

          <div className="space-y-2">
            <Label htmlFor="ec">Emergency contact (optional)</Label>
            <Input
              id="ec"
              type="tel"
              placeholder="+1 555 000 0000"
              value={emergency}
              onChange={(e) => setEmergency(e.target.value)}
            />
          </div>

          <Button type="submit" disabled={saving} size="lg" className="w-full shadow-glow">
            {saving && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
            Save and continue
          </Button>
        </form>
      </main>
    </div>
  );
}
