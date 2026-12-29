import { Component, useEffect, type ErrorInfo, type ReactNode } from "react";
import { BrowserRouter, Routes, Route, Navigate, Outlet } from "react-router-dom";
import { Toaster } from "sonner";
import { Loader2, AlertTriangle, RefreshCw } from "lucide-react";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { initializeMobileApp } from "@/lib/device";
import FcmListener from "@/components/FcmListener";

import AuthPage from "./pages/AuthPage";
import ResetPasswordPage from "./pages/ResetPasswordPage";
import Home from "./pages/Home";
import Onboarding from "./pages/Onboarding";
import DonorSetup from "./pages/DonorSetup";
import DonorProfile from "./pages/DonorProfile";
import BloodRequests from "./pages/BloodRequests";
import RequestDetail from "./pages/RequestDetail";
import DonorEligibility from "./pages/DonorEligibility";
import UserProfile from "./pages/UserProfile";
import AdminDashboard from "./pages/AdminDashboard";
import { NotFoundPage } from "./pages/NotFoundPage";

function LoadingScreen() {
  return (
    <div className="min-h-screen grid place-items-center bg-background">
      <div className="flex flex-col items-center gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
        <p className="text-sm font-medium text-muted-foreground">Loading BloodMap AI...</p>
      </div>
    </div>
  );
}

function ProtectedRoute() {
  const { session, loading } = useAuth();

  if (loading) return <LoadingScreen />;
  if (!session) return <Navigate to="/auth" replace />;

  return <Outlet />;
}

function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { session, loading } = useAuth();

  if (loading) return <LoadingScreen />;
  if (session) return <Navigate to="/home" replace />;

  return <>{children}</>;
}

function RootRedirect() {
  const { session, loading } = useAuth();

  if (loading) return <LoadingScreen />;
  return <Navigate to={session ? "/home" : "/auth"} replace />;
}

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      message: error?.message || "An unexpected error occurred.",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[AppErrorBoundary]", error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen grid place-items-center bg-[var(--gradient-soft)] p-6">
          <div className="glass-card rounded-2xl p-8 max-w-md w-full text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-destructive/10 text-destructive flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold">Something went wrong</h1>
            <p className="text-sm text-muted-foreground break-words">{this.state.message}</p>
            <div className="flex gap-2 justify-center pt-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90 transition cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" /> Reload App
              </button>
              <a
                href="/home"
                onClick={() => this.setState({ hasError: false, message: "" })}
                className="inline-flex items-center rounded-lg border px-4 py-2 text-sm font-semibold hover:bg-muted transition"
              >
                Go Home
              </a>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default function App() {
  useEffect(() => {
    initializeMobileApp();
  }, []);

  return (
    <AppErrorBoundary>
      <AuthProvider>
        <BrowserRouter>
          <FcmListener />
          <Routes>
            <Route path="/" element={<RootRedirect />} />
            <Route
              path="/auth"
              element={
                <PublicOnlyRoute>
                  <AuthPage />
                </PublicOnlyRoute>
              }
            />
            <Route path="/reset-password" element={<ResetPasswordPage />} />

            {/* Protected routes */}
            <Route element={<ProtectedRoute />}>
              <Route path="/home" element={<Home />} />
              <Route path="/profile" element={<UserProfile />} />
              <Route path="/onboarding" element={<Onboarding />} />
              <Route path="/donor-setup" element={<DonorSetup />} />
              <Route path="/donors/:id" element={<DonorProfile />} />
              <Route path="/requests" element={<BloodRequests />} />
              <Route path="/requests/:id" element={<RequestDetail />} />
              <Route path="/eligibility" element={<DonorEligibility />} />
            </Route>

            <Route path="/admin" element={<AdminDashboard />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
          <Toaster position="top-center" richColors closeButton />
        </BrowserRouter>
      </AuthProvider>
    </AppErrorBoundary>
  );
}
