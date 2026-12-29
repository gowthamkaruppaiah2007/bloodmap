import { createContext, useContext, useEffect, useState } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

interface AuthContextType {
  session: Session | null;
  user: User | null;
  loading: boolean;
}

const AuthContext = createContext<AuthContextType>({
  session: null,
  user: null,
  loading: true,
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    let unsubscribe: (() => void) | undefined;

    try {
      // 1. Fetch initial session from Supabase local storage
      supabase.auth
        .getSession()
        .then(({ data, error }) => {
          if (error) {
            console.error("[Auth] Failed to restore session:", error.message);
          }
          if (mounted) {
            setSession(data?.session ?? null);
            setUser(data?.session?.user ?? null);
            setLoading(false);
          }
        })
        .catch((err) => {
          console.error("[Auth] Unexpected session error:", err);
          if (mounted) {
            setSession(null);
            setUser(null);
            setLoading(false);
          }
        });

      // 2. Listen to auth changes (login, logout, token refresh)
      const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
        if (event === "SIGNED_OUT") {
          try {
            localStorage.removeItem("bloodmap_admin");
          } catch {
            // ignore storage errors
          }
        }
        if (mounted) {
          setSession(s);
          setUser(s?.user ?? null);
          setLoading(false);
        }
      });
      unsubscribe = () => sub.subscription.unsubscribe();
    } catch (err) {
      console.error("[Auth] Failed to initialize Supabase auth:", err);
      if (mounted) {
        setSession(null);
        setUser(null);
        setLoading(false);
      }
    }

    return () => {
      mounted = false;
      unsubscribe?.();
    };
  }, []);

  return <AuthContext.Provider value={{ session, user, loading }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
