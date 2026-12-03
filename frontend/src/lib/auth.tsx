import type { Session } from "@supabase/supabase-js";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { supabase } from "./supabase";

interface AuthState {
  session: Session | null;
  loading: boolean;
  isAdmin: boolean;
  email: string;
  /** Module keys granted to this member (set by an admin; see modules/registry.tsx). */
  modules: string[];
}

/** Accounts made before per-module access existed. Keep in step with DEFAULT_MODULES in backend/app/deps.py. */
const DEFAULT_MODULES = ["quotations", "leave", "tasks"];

const AuthContext = createContext<AuthState>({ session: null, loading: true, isAdmin: false, email: "", modules: [] });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const stored = session?.user.app_metadata?.modules;
  const value: AuthState = {
    session,
    modules: Array.isArray(stored) ? stored : DEFAULT_MODULES,
    loading,
    isAdmin: session?.user.app_metadata?.role === "admin",
    email: session?.user.email ?? "",
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
