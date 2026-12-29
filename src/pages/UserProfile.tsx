import { useEffect, useState, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  User,
  Mail,
  Phone,
  MapPin,
  Heart,
  Calendar,
  Loader2,
  Save,
  CheckCircle2,
  Droplet,
  Compass,
  FileText,
  Sparkles,
  ArrowRight,
  Camera,
  Trash2,
  Upload,
  Pencil,
  Lock,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { processAndUploadAvatar } from "@/lib/avatarUtils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  getCurrentCoordinates,
  playMatchSuccessSound,
  triggerHaptic,
  triggerMatchSuccessVibration,
  triggerVibration,
} from "@/lib/device";
import Navbar from "@/components/Navbar";
import PushAlertsCard from "@/components/PushAlertsCard";

export default function UserProfile() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);

  // User auth & profile data
  const [userId, setUserId] = useState<string>("");
  const [email, setEmail] = useState<string>("");
  const [createdAt, setCreatedAt] = useState<string>("");

  // Profile form state
  const [fullName, setFullName] = useState<string>("");
  const [phone, setPhone] = useState<string>("");
  const [address, setAddress] = useState<string>("");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarBroken, setAvatarBroken] = useState<boolean>(false);
  const [uploadingAvatar, setUploadingAvatar] = useState<boolean>(false);
  const [userType, setUserType] = useState<"seeker" | "donor">("seeker");
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Donor specific state (if registered as donor)
  const [donorId, setDonorId] = useState<string | null>(null);
  const [bloodGroup, setBloodGroup] = useState<string>("O+");
  const [isAvailable, setIsAvailable] = useState<boolean>(true);
  const [emergencyContact, setEmergencyContact] = useState<string>("");
  const [availableDays, setAvailableDays] = useState<string[]>([]);
  const [startTime, setStartTime] = useState<string>("09:00");
  const [endTime, setEndTime] = useState<string>("18:00");

  // Activity stats
  const [myRequestsCount, setMyRequestsCount] = useState<number>(0);

  // Edit mode & full-screen save celebration state
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [showSaveSuccess, setShowSaveSuccess] = useState<boolean>(false);
  const successTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snapshotRef = useRef<{
    fullName: string;
    phone: string;
    address: string;
    bloodGroup: string;
    isAvailable: boolean;
    emergencyContact: string;
    startTime: string;
    endTime: string;
  } | null>(null);

  useEffect(() => {
    document.title = "My Profile · BloodMap AI";
    loadUserProfile();
    return () => {
      if (successTimerRef.current) clearTimeout(successTimerRef.current);
    };
  }, []);

  function enterEditMode() {
    snapshotRef.current = {
      fullName,
      phone,
      address,
      bloodGroup,
      isAvailable,
      emergencyContact,
      startTime,
      endTime,
    };
    void triggerVibration(35);
    setIsEditing(true);
  }

  function cancelEditMode() {
    if (snapshotRef.current) {
      setFullName(snapshotRef.current.fullName);
      setPhone(snapshotRef.current.phone);
      setAddress(snapshotRef.current.address);
      setBloodGroup(snapshotRef.current.bloodGroup);
      setIsAvailable(snapshotRef.current.isAvailable);
      setEmergencyContact(snapshotRef.current.emergencyContact);
      setStartTime(snapshotRef.current.startTime);
      setEndTime(snapshotRef.current.endTime);
    }
    setIsEditing(false);
  }

  async function loadUserProfile() {
    setLoading(true);
    try {
      const { data: authRes } = await supabase.auth.getUser();
      if (!authRes.user) {
        navigate("/auth");
        return;
      }

      const u = authRes.user;
      setUserId(u.id);
      setEmail(u.email ?? "");
      setCreatedAt(
        u.created_at
          ? new Date(u.created_at).toLocaleDateString("en-US", { month: "long", year: "numeric" })
          : "",
      );

      // 1. Fetch Profile Data, Donor record, and Request count in parallel
      const [{ data: p }, { data: d }, { count }] = await Promise.all([
        supabase.from("profiles").select("*").eq("id", u.id).maybeSingle(),
        supabase.from("donors").select("*").eq("user_id", u.id).maybeSingle(),
        supabase
          .from("blood_requests")
          .select("id", { count: "exact", head: true })
          .eq("user_id", u.id),
      ]);

      setAvatarBroken(false);

      if (p) {
        setFullName(p.full_name ?? (u.user_metadata?.full_name as string) ?? "");
        setPhone(p.phone ?? (u.user_metadata?.phone as string) ?? "");
        setAddress((p.address as string) ?? (u.user_metadata?.address as string) ?? "");
        setAvatarUrl(
          p.avatar_url ??
            (u.user_metadata?.avatar_url as string) ??
            (u.user_metadata?.picture as string) ??
            null,
        );
        if (p.user_type === "donor" || p.user_type === "seeker") {
          setUserType(p.user_type);
        }
      } else {
        setFullName((u.user_metadata?.full_name as string) ?? "");
        setPhone((u.user_metadata?.phone as string) ?? "");
        setAvatarUrl(
          (u.user_metadata?.avatar_url as string) ?? (u.user_metadata?.picture as string) ?? null,
        );
      }

      if (d) {
        setDonorId(d.id);
        setUserType("donor");
        setBloodGroup(d.blood_group || "O+");
        setIsAvailable(d.is_available);
        setEmergencyContact(d.emergency_contact ?? "");
        setAvailableDays(d.available_days ?? []);
        setStartTime(d.start_time ?? "09:00");
        setEndTime(d.end_time ?? "18:00");
      }

      setMyRequestsCount(count ?? 0);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to load profile.");
    } finally {
      setLoading(false);
    }
  }

  // Geolocation reverse lookup for current address
  async function detectCurrentLocation() {
    triggerHaptic();
    setLocating(true);
    try {
      const pos = await getCurrentCoordinates();
      const latitude = pos.lat;
      const longitude = pos.lng;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);
      try {
        // Free Nominatim OpenStreetMap reverse geocoding
        const res = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}`,
          { signal: controller.signal },
        );
        if (res.ok) {
          const data = await res.json();
          if (data && data.display_name) {
            setAddress(data.display_name);
            toast.success("Location address detected!");
          } else {
            setAddress(`Lat: ${latitude.toFixed(4)}, Lng: ${longitude.toFixed(4)}`);
          }
        } else {
          setAddress(`Lat: ${latitude.toFixed(4)}, Lng: ${longitude.toFixed(4)}`);
        }
      } catch {
        setAddress(`Lat: ${latitude.toFixed(4)}, Lng: ${longitude.toFixed(4)}`);
        toast.message("GPS coordinates detected (address lookup unavailable).");
      } finally {
        clearTimeout(timeoutId);
      }
    } catch (err: unknown) {
      toast.error("Could not retrieve current location: " + (err as Error)?.message);
    } finally {
      setLocating(false);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!isEditing) return;
    if (!fullName.trim()) return toast.error("Full Name cannot be empty.");
    if (phone.trim() && phone.replace(/\D/g, "").length < 7) {
      return toast.error("Please enter a valid phone number.");
    }
    setSaving(true);

    try {
      // 1. Update auth user metadata (skip storing huge base64 data URLs in JWT metadata)
      const isDataUrl = typeof avatarUrl === "string" && avatarUrl.startsWith("data:");
      const { error: authErr } = await supabase.auth.updateUser({
        data: {
          full_name: fullName.trim(),
          phone: phone.trim(),
          address: address.trim(),
          ...(isDataUrl ? {} : { avatar_url: avatarUrl }),
        },
      });
      if (authErr) {
        console.warn("[UserProfile] Auth metadata update warning:", authErr.message);
      }

      // 2. Update Profiles table
      const profileData: any = {
        id: userId,
        full_name: fullName.trim(),
        phone: phone.trim(),
        email: email,
        address: address.trim(),
        user_type: userType,
        updated_at: new Date().toISOString(),
      };
      if (avatarUrl !== undefined) {
        profileData.avatar_url = avatarUrl;
      }

      const { error: pErr } = await supabase.from("profiles").upsert(profileData);

      // Fallback if avatar_url column doesn't exist in profiles table yet
      if (pErr && pErr.message.includes("avatar_url")) {
        delete profileData.avatar_url;
        const { error: retryErr } = await supabase.from("profiles").upsert(profileData);
        if (retryErr) throw retryErr;
      } else if (pErr) {
        throw pErr;
      }

      // 3. Update Donor record if donor exists
      if (donorId) {
        const donorData: any = {
          full_name: fullName.trim(),
          whatsapp_number: phone.trim(),
          blood_group: bloodGroup,
          is_available: isAvailable,
          emergency_contact: emergencyContact.trim(),
          start_time: startTime,
          end_time: endTime,
          updated_at: new Date().toISOString(),
        };
        if (avatarUrl !== undefined) {
          donorData.avatar_url = avatarUrl;
        }

        const { error: dErr } = await supabase.from("donors").update(donorData).eq("id", donorId);

        if (dErr && dErr.message.includes("avatar_url")) {
          delete donorData.avatar_url;
          const { error: retryDErr } = await supabase
            .from("donors")
            .update(donorData)
            .eq("id", donorId);
          if (retryDErr) throw retryDErr;
        } else if (dErr) {
          throw dErr;
        }
      }

      toast.success("Profile & Address updated successfully!");
      setIsEditing(false);
      snapshotRef.current = null;

      // Full-screen animated tick celebration with sound & vibration
      setShowSaveSuccess(true);
      void triggerMatchSuccessVibration();
      playMatchSuccessSound();
      if (successTimerRef.current) clearTimeout(successTimerRef.current);
      successTimerRef.current = setTimeout(() => {
        setShowSaveSuccess(false);
      }, 2000);
    } catch (err: unknown) {
      toast.error((err as Error)?.message || "Failed to update profile.");
    } finally {
      setSaving(false);
    }
  }

  async function handleAvatarFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      return toast.error("Please select a valid image file (PNG, JPG, WebP).");
    }
    if (file.size > 10 * 1024 * 1024) {
      return toast.error("Please select an image smaller than 10 MB.");
    }

    const previousAvatar = avatarUrl;
    setUploadingAvatar(true);
    try {
      const uploadedUrl = await processAndUploadAvatar(userId, file);
      setAvatarBroken(false);
      setAvatarUrl(uploadedUrl);

      // 1. Update auth user metadata (only if not a large base64 data URL)
      if (!uploadedUrl.startsWith("data:")) {
        const { error: authErr } = await supabase.auth.updateUser({
          data: { avatar_url: uploadedUrl },
        });
        if (authErr) {
          console.warn("[UserProfile] Auth avatar metadata warning:", authErr.message);
        }
      }

      // 2. Persist to profiles table (with fallback if column doesn't exist yet)
      const pUpdate: any = {
        id: userId,
        full_name: fullName || "User",
        email: email,
        phone: phone,
        avatar_url: uploadedUrl,
        updated_at: new Date().toISOString(),
      };
      const { error: pErr } = await supabase.from("profiles").upsert(pUpdate);
      if (pErr && pErr.message.includes("avatar_url")) {
        delete pUpdate.avatar_url;
        const { error: retryPErr } = await supabase.from("profiles").upsert(pUpdate);
        if (retryPErr) throw retryPErr;
      } else if (pErr) {
        throw pErr;
      }

      // 3. Persist to donors table if donor
      if (donorId) {
        const dUpdate: any = { avatar_url: uploadedUrl, updated_at: new Date().toISOString() };
        const { error: dErr } = await supabase.from("donors").update(dUpdate).eq("id", donorId);
        if (dErr && dErr.message.includes("avatar_url")) {
          delete dUpdate.avatar_url;
          await supabase.from("donors").update(dUpdate).eq("id", donorId);
        } else if (dErr) {
          console.warn("[UserProfile] Donor avatar update warning:", dErr.message);
        }
      }

      toast.success("Profile photo updated successfully!");
    } catch (err: unknown) {
      setAvatarUrl(previousAvatar);
      toast.error((err as Error)?.message || "Failed to upload photo.");
    } finally {
      setUploadingAvatar(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  }

  async function handleRemoveAvatar() {
    setUploadingAvatar(true);
    try {
      const { error: pErr } = await supabase
        .from("profiles")
        .update({ avatar_url: null })
        .eq("id", userId);
      if (pErr && !pErr.message.includes("avatar_url")) {
        throw pErr;
      }

      await supabase.auth.updateUser({ data: { avatar_url: null } });

      if (donorId) {
        const { error: dErr } = await supabase
          .from("donors")
          .update({ avatar_url: null })
          .eq("id", donorId);
        if (dErr && !dErr.message.includes("avatar_url")) {
          console.warn("[UserProfile] Donor avatar removal warning:", dErr.message);
        }
      }

      setAvatarUrl(null);
      setAvatarBroken(false);
      toast.success("Profile photo removed.");
    } catch (err: unknown) {
      toast.error((err as Error)?.message || "Failed to remove profile photo.");
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function toggleDonorAvailability(val: boolean) {
    setIsAvailable(val);
    if (!donorId) return;
    try {
      const { error } = await supabase
        .from("donors")
        .update({ is_available: val })
        .eq("id", donorId);
      if (error) {
        toast.error("Could not update availability: " + error.message);
        setIsAvailable(!val);
      } else {
        toast.success(
          val ? "You are now marked as AVAILABLE for donations!" : "You are marked as UNAVAILABLE.",
        );
      }
    } catch (err: unknown) {
      setIsAvailable(!val);
      toast.error(err instanceof Error ? err.message : "Could not update availability.");
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--gradient-soft)] flex flex-col">
        <Navbar />
        <div className="flex-1 grid place-items-center">
          <div className="flex flex-col items-center gap-3">
            <Loader2 className="w-8 h-8 animate-spin text-primary" />
            <p className="text-sm font-medium text-muted-foreground">Loading your profile...</p>
          </div>
        </div>
      </div>
    );
  }

  const initials = fullName
    ? fullName
        .split(" ")
        .map((n) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : email.slice(0, 2).toUpperCase();

  return (
    <div className="min-h-screen bg-[var(--gradient-soft)] flex flex-col">
      <Navbar />

      <main className="max-w-4xl mx-auto px-4 py-6 sm:py-8 space-y-6 flex-1 w-full">
        {/* Profile Hero Header Card */}
        <div className="glass-card rounded-3xl overflow-hidden border border-border/80 shadow-xl">
          {/* Top Banner */}
          <div className="h-40 sm:h-44 bg-gradient-to-br from-red-700 via-rose-600 to-primary relative p-5 sm:p-6 flex items-start justify-between overflow-hidden">
            <div className="absolute -top-12 -right-12 w-48 h-48 rounded-full bg-white/15 blur-2xl pointer-events-none" />
            <div className="absolute -bottom-16 left-1/4 w-56 h-56 rounded-full bg-black/15 blur-3xl pointer-events-none" />
            <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 w-full">
              <Badge className="bg-white/20 hover:bg-white/30 text-white backdrop-blur-md border-white/25 text-xs px-3 py-1 font-semibold shadow-sm">
                <Sparkles className="w-3.5 h-3.5 mr-1.5" /> BloodMap AI Profile
              </Badge>
              <div className="flex items-center gap-2 flex-wrap">
                {createdAt && (
                  <span className="text-xs text-white/95 flex items-center gap-1.5 font-medium bg-black/25 px-3 py-1 rounded-full backdrop-blur-md border border-white/10">
                    <Calendar className="w-3.5 h-3.5 text-white/85" /> Member since {createdAt}
                  </span>
                )}
                {isEditing ? (
                  <Badge className="bg-amber-400/95 text-amber-950 text-xs px-3 py-1 font-extrabold border-0 shadow-sm">
                    <Pencil className="w-3 h-3 mr-1" /> Editing Mode
                  </Badge>
                ) : (
                  <Badge className="bg-black/25 text-white/95 text-xs px-3 py-1 font-semibold border border-white/15 backdrop-blur-md">
                    <Lock className="w-3 h-3 mr-1" /> Locked
                  </Badge>
                )}
              </div>
            </div>
          </div>

          {/* Profile Details Container */}
          <div className="px-5 sm:px-7 pb-6 pt-0 relative">
            <div className="flex flex-col md:flex-row items-center md:items-end justify-between gap-6 -mt-16 mb-6">
              {/* Avatar + Main User Details */}
              <div className="flex flex-col sm:flex-row items-center sm:items-end gap-5 text-center sm:text-left">
                {/* Profile Avatar (editable only in Edit Mode) */}
                <div className="relative group shrink-0">
                  <input
                    type="file"
                    ref={fileInputRef}
                    accept="image/*"
                    disabled={!isEditing || uploadingAvatar}
                    onChange={handleAvatarFileSelect}
                    className="hidden"
                  />
                  <div
                    onClick={() => isEditing && !uploadingAvatar && fileInputRef.current?.click()}
                    role={isEditing ? "button" : undefined}
                    tabIndex={isEditing ? 0 : -1}
                    onKeyDown={(e) =>
                      isEditing && e.key === "Enter" && fileInputRef.current?.click()
                    }
                    title={
                      isEditing
                        ? avatarUrl
                          ? "Tap to change profile photo"
                          : "Tap to add profile photo"
                        : "Tap Edit Profile to change photo"
                    }
                    className={`w-28 h-28 sm:w-32 sm:h-32 rounded-3xl bg-gradient-to-br from-primary to-rose-600 border-4 border-background shadow-2xl flex items-center justify-center text-white text-3xl sm:text-4xl font-extrabold tracking-wider overflow-hidden relative transition-all ${
                      isEditing
                        ? "cursor-pointer active:scale-95 hover:shadow-glow ring-2 ring-primary/40"
                        : "cursor-default"
                    }`}
                  >
                    {uploadingAvatar ? (
                      <Loader2 className="w-9 h-9 animate-spin text-white" />
                    ) : avatarUrl && !avatarBroken ? (
                      <img
                        src={avatarUrl}
                        alt={fullName || "Profile photo"}
                        onError={() => setAvatarBroken(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      initials
                    )}

                    {/* Touch / Hover Overlay only while editing */}
                    {isEditing && (
                      <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center text-white text-xs font-semibold gap-1 backdrop-blur-[2px]">
                        <Camera className="w-6 h-6 text-white" />
                        <span>{avatarUrl ? "Change Photo" : "Add Photo"}</span>
                      </div>
                    )}
                  </div>

                  {/* Camera Badge Trigger (shown only in Edit Mode) */}
                  {isEditing ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        fileInputRef.current?.click();
                      }}
                      disabled={uploadingAvatar}
                      className="absolute -bottom-1 -right-1 w-9 h-9 rounded-full bg-primary text-white flex items-center justify-center shadow-lg border-2 border-background hover:scale-110 active:scale-95 transition-transform cursor-pointer"
                      title={avatarUrl ? "Change profile photo" : "Add profile photo"}
                    >
                      <Camera className="w-4.5 h-4.5" />
                    </button>
                  ) : donorId ? (
                    <div
                      className="absolute -bottom-1.5 -right-1.5 px-2.5 py-0.5 rounded-full bg-gradient-to-r from-red-600 to-rose-500 text-white text-xs font-black shadow-lg border-2 border-background"
                      title={`Blood group ${bloodGroup}`}
                    >
                      {bloodGroup}
                    </div>
                  ) : null}
                </div>

                {/* User Text Info & Photo Actions */}
                <div className="space-y-1.5 sm:mb-1">
                  <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
                    {fullName || "User Profile"}
                  </h1>
                  <p className="text-sm text-muted-foreground flex items-center justify-center sm:justify-start gap-1.5 font-medium">
                    <Mail className="w-4 h-4 text-primary shrink-0" /> {email}
                  </p>

                  {/* Status + Photo Quick Actions */}
                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1.5">
                    {donorId ? (
                      <Badge
                        variant="default"
                        className="bg-gradient-to-r from-red-600 to-rose-500 text-white px-3 py-1 text-xs font-extrabold flex items-center gap-1.5 shadow-sm rounded-full"
                      >
                        <Droplet className="w-3.5 h-3.5 fill-white text-white" /> Donor (
                        {bloodGroup})
                      </Badge>
                    ) : (
                      <Badge
                        variant="secondary"
                        className="px-3 py-1 text-xs font-bold flex items-center gap-1.5 rounded-full border border-border"
                      >
                        <Heart className="w-3.5 h-3.5 text-primary fill-primary/20" /> Seeker
                        Account
                      </Badge>
                    )}

                    {isEditing && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={uploadingAvatar}
                          className="h-7 text-xs px-2.5 rounded-full border-primary/30 text-primary hover:bg-primary/10 font-semibold"
                        >
                          <Upload className="w-3 h-3 mr-1" />
                          {avatarUrl ? "Change Photo" : "Add Photo"}
                        </Button>

                        {avatarUrl && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={handleRemoveAvatar}
                            disabled={uploadingAvatar}
                            className="h-7 text-xs px-2 rounded-full text-rose-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                            title="Remove profile photo"
                          >
                            <Trash2 className="w-3 h-3 mr-1" /> Remove
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Edit Profile / Cancel Action */}
              <div className="flex items-center justify-center md:justify-end gap-2 shrink-0 w-full md:w-auto">
                {isEditing ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={cancelEditMode}
                    disabled={saving}
                    className="rounded-xl h-10 px-4 font-semibold w-full md:w-auto"
                  >
                    <X className="w-4 h-4 mr-1.5" /> Cancel Editing
                  </Button>
                ) : (
                  <Button
                    type="button"
                    onClick={enterEditMode}
                    className="gradient-hero text-white shadow-glow rounded-xl h-10 px-5 font-bold hover:scale-[1.03] active:scale-95 transition-transform w-full md:w-auto cursor-pointer"
                  >
                    <Pencil className="w-4 h-4 mr-2" /> Edit Profile
                  </Button>
                )}
              </div>
            </div>

            {/* Quick Stats Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-5 border-t border-border/80">
              <div className="p-4 rounded-2xl bg-gradient-to-br from-primary/5 to-transparent border border-primary/15 flex items-center gap-3.5 hover:-translate-y-0.5 transition-transform">
                <div className="w-11 h-11 rounded-2xl bg-primary/15 flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-bold block">
                    Blood Requests
                  </span>
                  <span className="text-lg font-extrabold text-foreground">
                    {myRequestsCount} {myRequestsCount === 1 ? "Request" : "Requests"}
                  </span>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-gradient-to-br from-rose-500/5 to-transparent border border-rose-500/15 flex items-center gap-3.5 hover:-translate-y-0.5 transition-transform">
                <div className="w-11 h-11 rounded-2xl bg-rose-500/15 flex items-center justify-center shrink-0">
                  <Droplet className="w-5 h-5 text-rose-500 fill-rose-500" />
                </div>
                <div>
                  <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-bold block">
                    Donor Status
                  </span>
                  <span className="text-lg font-extrabold text-foreground">
                    {donorId ? (isAvailable ? "Available" : "Busy") : "Not Registered"}
                  </span>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-gradient-to-br from-emerald-500/5 to-transparent border border-emerald-500/15 flex items-center gap-3.5 hover:-translate-y-0.5 transition-transform">
                <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 flex items-center justify-center shrink-0">
                  <Phone className="w-5 h-5 text-emerald-600" />
                </div>
                <div className="min-w-0 flex-1">
                  <span className="text-[11px] uppercase tracking-wider text-muted-foreground font-bold block">
                    Contact Phone
                  </span>
                  <span className="text-base font-extrabold text-foreground truncate block">
                    {phone || "Not set"}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Register as Donor Banner for Non-Donors */}
        {!donorId && (
          <div className="rounded-3xl p-6 bg-gradient-to-r from-red-600 via-rose-600 to-primary text-white shadow-xl flex flex-col md:flex-row items-center justify-between gap-6 relative overflow-hidden">
            <div className="absolute -right-10 -bottom-10 w-48 h-48 bg-white/10 rounded-full blur-2xl pointer-events-none" />
            <div className="space-y-2 text-center md:text-left relative z-10">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/20 text-xs font-semibold backdrop-blur">
                <Heart className="w-3.5 h-3.5 fill-white" /> Save Lives in Your Community
              </div>
              <h2 className="text-2xl font-extrabold tracking-tight">Become a Registered Donor</h2>
              <p className="text-sm text-white/90 max-w-xl">
                You are currently registered as a Blood Seeker. Registering as a donor allows people
                in critical emergency need nearby to find your blood group when seconds count.
              </p>
            </div>
            <Button
              asChild
              size="lg"
              className="bg-white text-red-600 hover:bg-white/90 font-extrabold px-6 py-6 rounded-2xl shadow-lg shrink-0 relative z-10 hover:scale-105 transition-transform"
            >
              <Link to="/donor-setup" className="flex items-center gap-2">
                <Droplet className="w-5 h-5 fill-red-600" />
                Register as a Donor Now
                <ArrowRight className="w-4 h-4" />
              </Link>
            </Button>
          </div>
        )}

        {/* Profile Edit & Address Form */}
        <form onSubmit={handleSaveProfile} className="space-y-6">
          {/* Edit Mode Hint Banner */}
          {!isEditing ? (
            <div className="rounded-2xl border border-border/80 bg-muted/40 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="flex items-center gap-2 font-medium">
                <Lock className="w-4 h-4 text-primary shrink-0" />
                Your profile details are protected. Click{" "}
                <strong className="text-foreground">Edit Profile</strong> to make changes.
              </span>
              <button
                type="button"
                onClick={enterEditMode}
                className="text-primary font-bold hover:underline cursor-pointer"
              >
                Unlock Editing
              </button>
            </div>
          ) : (
            <div className="rounded-2xl border border-primary/30 bg-primary/5 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-primary font-semibold">
              <span className="flex items-center gap-2">
                <Pencil className="w-4 h-4 shrink-0" />
                Edit mode is active — update your details below and tap{" "}
                <strong className="underline">Save Changes</strong>.
              </span>
            </div>
          )}

          {/* Section 1: My Address */}
          <div
            className={`glass-card rounded-3xl p-6 border shadow-lg space-y-4 transition-all ${
              isEditing ? "border-primary/30 ring-1 ring-primary/10" : "border-border"
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-primary/10 flex items-center justify-center shrink-0">
                  <MapPin className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <h2 className="text-lg font-bold">My Address Details</h2>
                  <p className="text-xs text-muted-foreground">
                    Add and manage your residential or emergency address
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={detectCurrentLocation}
                disabled={!isEditing || locating}
                className="text-xs font-semibold rounded-xl self-start sm:self-auto"
              >
                {locating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />
                ) : (
                  <Compass className="w-3.5 h-3.5 mr-1.5 text-primary" />
                )}
                Auto-Detect Location
              </Button>
            </div>

            <div className="space-y-2">
              <Label htmlFor="user-address" className="font-semibold text-sm">
                Full Address
              </Label>
              <Textarea
                id="user-address"
                rows={3}
                disabled={!isEditing}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Enter street, landmark, city, state, and pincode (e.g. 123 Health Ave, Anna Nagar, Chennai, 600040)"
                className="resize-none rounded-2xl focus:ring-2 focus:ring-primary text-sm p-3.5 disabled:opacity-75 disabled:cursor-default disabled:bg-muted/30"
              />
              <p className="text-xs text-muted-foreground flex items-center gap-1.5 pt-1 font-medium">
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                Your address helps match nearby blood requests and emergency alerts efficiently.
              </p>
            </div>
          </div>

          {/* Section 2: Personal Information */}
          <div
            className={`glass-card rounded-3xl p-6 border shadow-lg space-y-4 transition-all ${
              isEditing ? "border-primary/30 ring-1 ring-primary/10" : "border-border"
            }`}
          >
            <div className="flex items-center gap-3 border-b border-border pb-4">
              <div className="w-10 h-10 rounded-2xl bg-primary/10 flex items-center justify-center shrink-0">
                <User className="w-5 h-5 text-primary" />
              </div>
              <div>
                <h2 className="text-lg font-bold">Personal Information</h2>
                <p className="text-xs text-muted-foreground">
                  {isEditing
                    ? "Update your personal contact details"
                    : "Your saved contact details"}
                </p>
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-5">
              <div className="space-y-2">
                <Label htmlFor="user-fullname" className="font-semibold text-sm">
                  Full Name
                </Label>
                <Input
                  id="user-fullname"
                  required
                  disabled={!isEditing}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="John Doe"
                  className="rounded-xl h-11 text-sm disabled:opacity-75 disabled:cursor-default disabled:bg-muted/30"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="user-email" className="font-semibold text-sm">
                  Email Address (Account)
                </Label>
                <Input
                  id="user-email"
                  type="email"
                  disabled
                  value={email}
                  className="bg-muted opacity-80 cursor-not-allowed rounded-xl h-11 text-sm"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="user-phone" className="font-semibold text-sm">
                  Phone / WhatsApp Number
                </Label>
                <Input
                  id="user-phone"
                  type="tel"
                  required
                  disabled={!isEditing}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="rounded-xl h-11 text-sm disabled:opacity-75 disabled:cursor-default disabled:bg-muted/30"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="user-role" className="font-semibold text-sm">
                  Account Role
                </Label>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Badge
                    variant={donorId ? "default" : "secondary"}
                    className="px-3.5 py-2 text-xs font-bold rounded-xl"
                  >
                    {donorId ? "Registered Donor" : "Blood Seeker (Non-Donor)"}
                  </Badge>
                  {!donorId && (
                    <Button
                      asChild
                      size="sm"
                      className="bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl shadow-glow"
                    >
                      <Link to="/donor-setup" className="flex items-center gap-1.5">
                        <Heart className="w-4 h-4 fill-white" /> Register as a Donor
                      </Link>
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: Donor Settings (if donor) */}
          {donorId && (
            <div
              className={`glass-card rounded-3xl p-6 border shadow-lg space-y-4 transition-all ${
                isEditing ? "border-primary/30 ring-1 ring-primary/10" : "border-border"
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-red-500/10 flex items-center justify-center shrink-0">
                    <Droplet className="w-5 h-5 fill-red-500 text-red-500" />
                  </div>
                  <div>
                    <h2 className="text-lg font-bold">Donor & Availability Settings</h2>
                    <p className="text-xs text-muted-foreground">
                      Manage your donor card details and availability status
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3 bg-muted/50 px-3.5 py-1.5 rounded-2xl border border-border w-fit">
                  <span className="text-xs font-bold flex items-center gap-1.5">
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        isAvailable ? "bg-emerald-500" : "bg-rose-500"
                      }`}
                    />
                    {isAvailable ? "Available" : "Busy"}
                  </span>
                  <Switch
                    checked={isAvailable}
                    disabled={!isEditing}
                    onCheckedChange={toggleDonorAvailability}
                  />
                </div>
              </div>

              <div className="grid md:grid-cols-2 gap-5">
                <div className="space-y-2">
                  <Label htmlFor="donor-bloodgroup" className="font-semibold text-sm">
                    Blood Group
                  </Label>
                  <select
                    id="donor-bloodgroup"
                    disabled={!isEditing}
                    value={bloodGroup}
                    onChange={(e) => setBloodGroup(e.target.value)}
                    className="w-full h-11 rounded-xl border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring font-medium disabled:opacity-75 disabled:cursor-default disabled:bg-muted/30"
                  >
                    {["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"].map((bg) => (
                      <option key={bg} value={bg}>
                        {bg}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="donor-emergency" className="font-semibold text-sm">
                    Emergency Contact Number
                  </Label>
                  <Input
                    id="donor-emergency"
                    type="tel"
                    disabled={!isEditing}
                    value={emergencyContact}
                    onChange={(e) => setEmergencyContact(e.target.value)}
                    placeholder="+91 91234 56789"
                    className="rounded-xl h-11 text-sm disabled:opacity-75 disabled:cursor-default disabled:bg-muted/30"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="start-time" className="font-semibold text-sm">
                    Available From (Time)
                  </Label>
                  <Input
                    id="start-time"
                    type="time"
                    disabled={!isEditing}
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="rounded-xl h-11 text-sm disabled:opacity-75 disabled:cursor-default disabled:bg-muted/30"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="end-time" className="font-semibold text-sm">
                    Available Until (Time)
                  </Label>
                  <Input
                    id="end-time"
                    type="time"
                    disabled={!isEditing}
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="rounded-xl h-11 text-sm disabled:opacity-75 disabled:cursor-default disabled:bg-muted/30"
                  />
                </div>
              </div>

              {availableDays.length > 0 && (
                <div className="pt-2">
                  <Label className="text-xs font-semibold text-muted-foreground mb-1.5 block">
                    Active Donation Days
                  </Label>
                  <div className="flex flex-wrap gap-1.5">
                    {availableDays.map((day) => (
                      <Badge
                        key={day}
                        variant="secondary"
                        className="text-xs rounded-lg px-2.5 py-1 font-medium"
                      >
                        {day}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Bottom Action Bar */}
          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2">
            <Button asChild variant="outline" className="rounded-xl h-11 px-5">
              <Link to="/home">Back to Home</Link>
            </Button>

            {isEditing ? (
              <div className="flex flex-col sm:flex-row gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={cancelEditMode}
                  className="rounded-xl h-11 px-6 font-semibold"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={saving}
                  size="lg"
                  className="gradient-hero text-white shadow-glow px-8 rounded-xl h-11 font-bold hover:scale-[1.02] active:scale-95 transition-transform cursor-pointer"
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin mr-2" />
                  ) : (
                    <Save className="w-4 h-4 mr-2" />
                  )}
                  Save Changes
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                onClick={enterEditMode}
                size="lg"
                className="gradient-hero text-white shadow-glow px-8 rounded-xl h-11 font-bold hover:scale-[1.02] active:scale-95 transition-transform cursor-pointer"
              >
                <Pencil className="w-4 h-4 mr-2" /> Edit Profile
              </Button>
            )}
          </div>
        </form>

        {/* Push Notifications (FCM) — always available without entering Edit Mode */}
        <PushAlertsCard />
      </main>

      {/* Full-Screen Animated Save Tick Celebration Overlay */}
      {showSaveSuccess && (
        <div
          onClick={() => setShowSaveSuccess(false)}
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
                Profile Saved!
              </h2>
              <p className="text-sm text-white/85 font-medium">
                Your details have been updated successfully.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
