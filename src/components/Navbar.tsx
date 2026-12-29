import { useState, useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  Droplet,
  FileText,
  Sparkles,
  LogOut,
  Menu,
  X,
  User,
  Heart,
  Home as HomeIcon,
  Bell,
  BellRing,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import {
  getNotificationPermissionState,
  getSavedFcmToken,
  isFirebaseConfigured,
  registerDonorFcmToken,
} from "@/lib/fcm";
import { triggerHaptic } from "@/lib/device";

export default function Navbar() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileType, setProfileType] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarBroken, setAvatarBroken] = useState(false);
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  const [enablingAlerts, setEnablingAlerts] = useState(false);

  const userEmail = user?.email ?? null;

  useEffect(() => {
    setAlertsEnabled(getNotificationPermissionState() === "granted" && Boolean(getSavedFcmToken()));
  }, [user, location.pathname]);

  async function handleQuickEnableAlerts() {
    if (enablingAlerts) return;
    if (!isFirebaseConfigured()) {
      navigate("/profile");
      return;
    }
    if (alertsEnabled) {
      navigate("/profile");
      return;
    }
    triggerHaptic();
    setEnablingAlerts(true);
    try {
      const res = await registerDonorFcmToken({ prompt: true });
      if (res.status === "enabled" && res.token) {
        setAlertsEnabled(true);
        toast.success("FCM push alerts enabled!");
      } else {
        toast.error(res.message || "Could not enable push alerts.");
      }
    } finally {
      setEnablingAlerts(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    setAvatarBroken(false);

    if (!user) {
      setProfileType(null);
      setAvatarUrl(null);
      return;
    }

    (async () => {
      try {
        const [{ data: p }, { data: d }] = await Promise.all([
          supabase.from("profiles").select("user_type, avatar_url").eq("id", user.id).maybeSingle(),
          supabase.from("donors").select("id").eq("user_id", user.id).maybeSingle(),
        ]);

        if (cancelled) return;

        setAvatarUrl(
          p?.avatar_url ??
            (user.user_metadata?.avatar_url as string) ??
            (user.user_metadata?.picture as string) ??
            null,
        );

        if (d) {
          setProfileType("donor");
        } else {
          setProfileType(p?.user_type ?? "seeker");
        }
      } catch (err) {
        console.warn("[Navbar] Failed to load profile metadata:", err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user, location.pathname]);

  // Close mobile drawer on route change
  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  async function handleLogout() {
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.warn("[Navbar] Sign out error:", err);
    } finally {
      try {
        localStorage.removeItem("bloodmap_admin");
      } catch {
        // ignore storage errors
      }
      navigate("/auth");
    }
  }

  const isActive = (path: string) => location.pathname === path;

  return (
    <header className="sticky top-0 z-50 glass-card border-x-0 border-t-0 rounded-none shadow-sm">
      <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between gap-2">
        {/* Brand logo & title */}
        <Link
          to="/home"
          className="flex items-center gap-2 font-extrabold text-primary hover:opacity-90 transition whitespace-nowrap shrink-0"
        >
          <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center shadow-glow shrink-0">
            <Droplet className="w-5 h-5 fill-primary text-primary" />
          </div>
          <span className="text-lg sm:text-xl tracking-tight">BloodMap AI</span>
        </Link>

        {/* Desktop Navigation */}
        <nav className="hidden md:flex items-center gap-1.5">
          <Button
            asChild
            variant={isActive("/home") ? "secondary" : "ghost"}
            size="sm"
            className="font-medium"
          >
            <Link to="/home">
              <HomeIcon className="w-4 h-4 mr-1.5 text-primary" /> Home
            </Link>
          </Button>

          <Button
            asChild
            variant={isActive("/requests") ? "secondary" : "ghost"}
            size="sm"
            className="font-medium"
          >
            <Link to="/requests">
              <FileText className="w-4 h-4 mr-1.5 text-primary" /> Blood Requests
            </Link>
          </Button>

          <Button
            asChild
            variant={isActive("/eligibility") ? "secondary" : "ghost"}
            size="sm"
            className="font-medium"
          >
            <Link to="/eligibility">
              <Sparkles className="w-4 h-4 mr-1.5 text-primary" /> Eligibility AI
            </Link>
          </Button>

          {userEmail && (
            <Button
              asChild
              variant={isActive("/profile") ? "secondary" : "ghost"}
              size="sm"
              className="font-medium"
            >
              <Link to="/profile">
                {avatarUrl && !avatarBroken ? (
                  <img
                    src={avatarUrl}
                    alt="Profile photo"
                    onError={() => setAvatarBroken(true)}
                    className="w-5 h-5 rounded-full object-cover mr-1.5 border border-primary/30"
                  />
                ) : (
                  <User className="w-4 h-4 mr-1.5 text-primary" />
                )}
                Profile
              </Link>
            </Button>
          )}

          {userEmail && profileType !== "donor" && (
            <Button
              asChild
              variant="outline"
              size="sm"
              className="border-primary/40 text-primary font-semibold"
            >
              <Link to="/donor-setup">
                <Heart className="w-4 h-4 mr-1.5 text-red-500 fill-red-500" /> Become a Donor
              </Link>
            </Button>
          )}

          {userEmail && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={enablingAlerts}
              onClick={handleQuickEnableAlerts}
              title={alertsEnabled ? "FCM Push Alerts Active" : "Enable FCM Push Alerts"}
              aria-label={alertsEnabled ? "FCM Push Alerts Active" : "Enable FCM Push Alerts"}
              className="relative w-9 h-9 rounded-xl"
            >
              {alertsEnabled ? (
                <>
                  <BellRing className="w-4 h-4 text-emerald-600" />
                  <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-emerald-500" />
                </>
              ) : (
                <Bell className="w-4 h-4 text-primary" />
              )}
            </Button>
          )}

          {userEmail ? (
            <Button
              onClick={handleLogout}
              variant="ghost"
              size="sm"
              className="text-muted-foreground hover:text-foreground"
            >
              <LogOut className="w-4 h-4 mr-1.5" /> Sign out
            </Button>
          ) : (
            <Button asChild variant="default" size="sm" className="shadow-glow">
              <Link to="/auth">Sign in</Link>
            </Button>
          )}
        </nav>

        {/* Mobile Hamburger Toggle Button */}
        <div className="flex items-center gap-1 md:hidden">
          {userEmail && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={enablingAlerts}
              onClick={handleQuickEnableAlerts}
              aria-label={alertsEnabled ? "FCM Push Alerts Active" : "Enable FCM Push Alerts"}
              className="relative w-10 h-10 rounded-xl"
            >
              {alertsEnabled ? (
                <>
                  <BellRing className="w-5 h-5 text-emerald-600" />
                  <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-emerald-500" />
                </>
              ) : (
                <Bell className="w-5 h-5 text-primary" />
              )}
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label="Toggle Navigation Menu"
            className="w-10 h-10 rounded-xl"
          >
            {mobileOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </Button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="md:hidden border-t bg-background/95 backdrop-blur-md px-4 py-4 space-y-3 shadow-lg max-h-[calc(100vh-4rem)] overflow-y-auto animate-in slide-in-from-top duration-200">
          <div className="space-y-1">
            <Link
              to="/home"
              className={`flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-base transition ${
                isActive("/home") ? "bg-primary/10 text-primary font-semibold" : "hover:bg-muted"
              }`}
            >
              <HomeIcon className="w-5 h-5 text-primary" /> Home
            </Link>

            <Link
              to="/requests"
              className={`flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-base transition ${
                isActive("/requests")
                  ? "bg-primary/10 text-primary font-semibold"
                  : "hover:bg-muted"
              }`}
            >
              <FileText className="w-5 h-5 text-primary" /> Blood Requests
            </Link>

            <Link
              to="/eligibility"
              className={`flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-base transition ${
                isActive("/eligibility")
                  ? "bg-primary/10 text-primary font-semibold"
                  : "hover:bg-muted"
              }`}
            >
              <Sparkles className="w-5 h-5 text-primary" /> Eligibility AI
            </Link>

            {userEmail && (
              <Link
                to="/profile"
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl font-medium text-base transition ${
                  isActive("/profile")
                    ? "bg-primary/10 text-primary font-semibold"
                    : "hover:bg-muted"
                }`}
              >
                {avatarUrl && !avatarBroken ? (
                  <img
                    src={avatarUrl}
                    alt="Profile photo"
                    onError={() => setAvatarBroken(true)}
                    className="w-6 h-6 rounded-full object-cover border border-primary/30 shrink-0"
                  />
                ) : (
                  <User className="w-5 h-5 text-primary" />
                )}
                My Profile & Address
              </Link>
            )}

            {userEmail && profileType !== "donor" && (
              <Link
                to="/donor-setup"
                className="flex items-center gap-3 px-3 py-2.5 rounded-xl font-semibold text-primary bg-primary/5 hover:bg-primary/10 transition"
              >
                <Heart className="w-5 h-5 text-red-500 fill-red-500" /> Become a Donor
              </Link>
            )}
          </div>

          <div className="pt-3 border-t flex flex-col gap-2">
            {userEmail && (
              <div className="px-3 text-xs text-muted-foreground flex items-center gap-2">
                <User className="w-4 h-4 text-primary" />
                <span className="truncate">{userEmail}</span>
              </div>
            )}

            {userEmail ? (
              <Button
                onClick={handleLogout}
                variant="outline"
                className="w-full justify-center text-destructive"
              >
                <LogOut className="w-4 h-4 mr-2" /> Sign out
              </Button>
            ) : (
              <Button asChild className="w-full shadow-glow">
                <Link to="/auth">Sign in</Link>
              </Button>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
