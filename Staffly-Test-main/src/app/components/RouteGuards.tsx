import { Navigate, Outlet } from "react-router";
import { useAuth } from "../context/AuthContext";

function FullScreenLoader() {
  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-white"></div>
    </div>
  );
}

/**
 * RequireAuth — for admin / hr_manager dashboard routes.
 *
 * BUG 3 FIX: Super admins hitting /dashboard are redirected to /super-admin.
 * BUG 2 (partial): Relies on isLoading being correct (fixed in AuthContext).
 */
export function RequireAuth() {
  const { isAuthenticated, currentUser, isLoading } = useAuth();
  if (isLoading) return <FullScreenLoader />;
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  // BUG 3 FIX: super_admin must go to their own panel, not the HR dashboard
  if (currentUser?.role === "super_admin") return <Navigate to="/super-admin" replace />;
  // Employee belongs in the portal, not the HR dashboard
  if (currentUser?.role === "employee") return <Navigate to="/portal" replace />;
  return <Outlet />;
}

/**
 * RequireEmployee — for employee portal routes (/portal).
 */
export function RequireEmployee() {
  const { isAuthenticated, currentUser, isLoading } = useAuth();
  if (isLoading) return <FullScreenLoader />;
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  // Non-employees who somehow reach /portal are redirected to their correct home
  if (currentUser?.role === "super_admin") return <Navigate to="/super-admin" replace />;
  if (currentUser?.role !== "employee") return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}

/**
 * GuestOnly — for /login and /demo.
 * Redirects authenticated users to their correct home based on role.
 */
export function GuestOnly() {
  const { isAuthenticated, currentUser, isLoading } = useAuth();
  if (isLoading) return <FullScreenLoader />;
  if (isAuthenticated) {
    switch (currentUser?.role) {
      case "super_admin":
        return <Navigate to="/super-admin" replace />;
      case "employee":
        return <Navigate to="/portal" replace />;
      default:
        // admin and hr_manager
        return <Navigate to="/dashboard" replace />;
    }
  }
  return <Outlet />;
}

/**
 * RequireAdmin — for admin-only pages within /dashboard.
 *
 * BUG 4 FIX: Previously checked role !== "admin" which blocked super_admin.
 * Now allows both "admin" and "super_admin".
 */
export function RequireAdmin() {
  const { currentUser, isLoading } = useAuth();
  if (isLoading) return <FullScreenLoader />;
  // BUG 4 FIX: super_admin should also be allowed through admin-only pages
  if (currentUser?.role !== "admin" && currentUser?.role !== "super_admin") {
    return <Navigate to="/dashboard" replace />;
  }
  return <Outlet />;
}

/**
 * RequireSuperAdmin — for /super-admin routes.
 */
export function RequireSuperAdmin() {
  const { currentUser, isAuthenticated, isLoading } = useAuth();
  if (isLoading) return <FullScreenLoader />;
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  if (currentUser?.role !== "super_admin") return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}

/**
 * RequireHROrAdmin — for pages accessible to both hr_manager and admin/super_admin.
 * Exported for use in future protected routes.
 */
export function RequireHROrAdmin() {
  const { currentUser, isAuthenticated, isLoading } = useAuth();
  if (isLoading) return <FullScreenLoader />;
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  const allowed: string[] = ["super_admin", "admin", "hr_manager"];
  if (!currentUser?.role || !allowed.includes(currentUser.role)) {
    return <Navigate to="/portal" replace />;
  }
  return <Outlet />;
}
