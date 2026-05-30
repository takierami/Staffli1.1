import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from "react";
import { authService } from "../lib/supabase/authService";
import { profileService } from "../lib/supabase/profileService";
import { supabaseAdmin } from "../lib/supabase/supabaseAdmin";

export type UserRole = "super_admin" | "admin" | "hr_manager" | "employee";

export type AccountStatus = "active" | "frozen" | "suspended" | "disabled";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  nameAr: string;
  role: UserRole;
  status: AccountStatus;
  organizationId?: string;
  avatar?: string;
  employeeId?: string;
  department?: string;
  position?: string;
  lastLogin?: string;
  createdAt: string;
  createdBy: string;
  passwordResetRequired?: boolean;
}

export interface ManagedAccount extends AuthUser {
  password?: string;
  loginCount: number;
  failedAttempts: number;
}

// Permission definitions
export const PERMISSIONS = {
  // Modules
  dashboard: ["super_admin", "admin", "hr_manager"],
  employees: ["super_admin", "admin", "hr_manager"],
  attendance: ["super_admin", "admin", "hr_manager"],
  leaves: ["super_admin", "admin", "hr_manager"],
  payroll: ["super_admin", "admin", "hr_manager"],
  performance: ["super_admin", "admin", "hr_manager"],
  promotions: ["super_admin", "admin", "hr_manager"],
  recruitment: ["super_admin", "admin", "hr_manager"],
  training: ["super_admin", "admin", "hr_manager"],
  documents: ["super_admin", "admin", "hr_manager"],
  customization: ["super_admin", "admin"],
  settings: ["super_admin", "admin", "hr_manager"],
  admin_privilege: ["super_admin", "admin"],
  // Employee portal modules
  portal: ["employee"],
  portal_leave: ["employee"],
  portal_documents: ["employee"],
  portal_training: ["employee"],
  portal_profile: ["employee"],
  // Actions
  create_admin: ["super_admin", "admin"],
  create_hr_manager: ["super_admin", "admin"],
  create_employee: ["super_admin", "admin", "hr_manager"],
  manage_accounts: ["super_admin", "admin"],
  reset_passwords: ["super_admin", "admin"],
  freeze_accounts: ["super_admin", "admin"],
  view_all_employees: ["super_admin", "admin", "hr_manager"],
  view_own_profile: ["super_admin", "admin", "hr_manager", "employee"],
} as const;

export function hasPermission(role: UserRole, permission: keyof typeof PERMISSIONS): boolean {
  if (role === "super_admin") return true;
  return (PERMISSIONS[permission as keyof typeof PERMISSIONS] as readonly string[]).includes(role);
}

interface AuthContextType {
  currentUser: AuthUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<{ success: boolean; message: string }>;
  logout: () => void;
  can: (permission: keyof typeof PERMISSIONS) => boolean;
  refreshCurrentUser: () => Promise<void>;
  // Account management (admin only)
  accounts: ManagedAccount[];
  createAccount: (data: Omit<ManagedAccount, "id" | "createdAt" | "loginCount" | "failedAttempts">) => ManagedAccount;
  updateAccount: (id: string, data: Partial<ManagedAccount>) => void;
  deleteAccount: (id: string) => void;
  resetPassword: (id: string, newPassword: string) => void;
  setAccountStatus: (id: string, status: AccountStatus) => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

/**
 * Builds an AuthUser object from a Supabase session + profile row.
 */
async function loadUserProfile(userId: string, email: string): Promise<AuthUser | null> {
  try {
    let profile = await profileService.getProfile(userId);

    // BUG 9 FIX: If profile is missing despite a valid session, attempt to create it
    if (!profile) {
      console.warn("Auth: Profile missing for authenticated user, creating from JWT metadata...");
      try {
        profile = await profileService.createProfile({
          id: userId,
          email,
          full_name: email.split("@")[0],
          role: "employee",
        });
      } catch (createErr) {
        console.error("Auth: Could not create missing profile:", createErr);
        return null;
      }
    }

    if (!profile) return null;

    return {
      id: userId,
      email,
      name: profile.full_name,
      nameAr: profile.full_name_ar || "",
      role: profile.role as UserRole,
      status: profile.status as AccountStatus,
      organizationId: profile.organization_id,
      avatar: profile.avatar_url,
      employeeId: profile.employee_id,
      department: profile.department,
      position: profile.position,
      createdAt: profile.created_at,
      createdBy: "system",
    };
  } catch (err) {
    console.error("Auth: Failed to load user profile:", err);
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  // BUG 1 FIX: Start as true — only set to false once the initial session check is complete
  const [isLoading, setIsLoading] = useState(true);
  const [accounts, setAccounts] = useState<ManagedAccount[]>([]);

  useEffect(() => {
    let mounted = true;

    // BUG 1 FIX: Single authoritative loading path.
    // loadSession() owns `isLoading`. The onAuthStateChange listener
    // handles subsequent events but never touches isLoading directly.
    async function loadSession() {
      try {
        const session = await authService.getSession();
        if (session?.user && mounted) {
          const user = await loadUserProfile(session.user.id, session.user.email!);
          if (mounted) {
            setCurrentUser(user);
            if (user) {
              console.log("Auth: Session restored", { id: user.id, role: user.role });
            } else {
              // Profile load failed despite valid session — sign out to reset state
              console.error("Auth: Valid session but profile load failed. Signing out.");
              await authService.signOut();
            }
          }
        }
      } catch (error) {
        console.error("Auth: Failed to restore session:", error);
      } finally {
        // BUG 1 FIX: Only set loading=false here, after the definitive check is done
        if (mounted) setIsLoading(false);
      }
    }

    loadSession();

    // BUG 12 FIX: Handle ALL relevant auth events, not just SIGNED_IN and SIGNED_OUT
    const { data: authListener } = authService.onAuthStateChange(async (event, session) => {
      // Skip INITIAL_SESSION — loadSession() already handles initial state and isLoading.
      // All other events (SIGNED_IN from login(), TOKEN_REFRESHED) must release isLoading
      // because login() calls setIsLoading(true) and relies on this handler to clear it.
      if (event === "INITIAL_SESSION") return;

      if ((event === "SIGNED_IN" || event === "TOKEN_REFRESHED") && session?.user) {
        try {
          const user = await loadUserProfile(session.user.id, session.user.email!);
          if (mounted) {
            setCurrentUser(user);
            if (user) {
              console.log(`Auth: ${event}`, { id: user.id, role: user.role });
            } else {
              // Profile load failed after explicit sign-in — sign out cleanly
              console.error("Auth: Profile missing after SIGNED_IN, signing out.");
              await authService.signOut();
            }
          }
        } catch (error) {
          console.error("Auth: Failed to fetch profile on auth event:", error);
          if (mounted) setCurrentUser(null);
        } finally {
          // CRITICAL: login() sets isLoading(true) and never resets it on success.
          // This is the ONLY place that releases the loading state for the login flow.
          if (mounted) setIsLoading(false);
        }
      } else if (event === "SIGNED_OUT") {
        if (mounted) {
          setCurrentUser(null);
          setAccounts([]);
          setIsLoading(false);
        }
      }
    });

    return () => {
      mounted = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  // Load managed accounts when current user changes (admin/super_admin only)
  useEffect(() => {
    let mounted = true;
    async function loadAccounts() {
      if (currentUser && (currentUser.role === "admin" || currentUser.role === "super_admin")) {
        try {
          const profiles = await profileService.getProfiles(currentUser.organizationId);
          if (mounted) {
            setAccounts(profiles.map(p => ({
              id: p.id,
              email: p.email,
              name: p.full_name,
              nameAr: p.full_name_ar || "",
              role: p.role as UserRole,
              status: p.status as AccountStatus,
              organizationId: p.organization_id,
              avatar: p.avatar_url,
              employeeId: p.employee_id,
              department: p.department,
              position: p.position,
              createdAt: p.created_at,
              createdBy: "system",
              loginCount: 0,
              failedAttempts: 0,
            })));
          }
        } catch (error) {
          console.error("Auth: Failed to load accounts:", error);
        }
      }
    }
    loadAccounts();
    return () => { mounted = false; };
  }, [currentUser]);

  const refreshCurrentUser = useCallback(async () => {
    const session = await authService.getSession();
    if (session?.user) {
      const user = await loadUserProfile(session.user.id, session.user.email!);
      setCurrentUser(user);
    }
  }, []);

  const login = useCallback(async (email: string, password: string): Promise<{ success: boolean; message: string }> => {
    setIsLoading(true);
    try {
      await authService.signIn(email, password);
      // isLoading is released in the onAuthStateChange SIGNED_IN handler's finally block.
      // This ensures the loading state persists until the profile is fully loaded.
      return { success: true, message: "Login successful." };
    } catch (error: any) {
      // Sign-in itself failed (wrong credentials, network error, etc.)
      setIsLoading(false);
      return { success: false, message: error.message || "Login failed. Please check your credentials." };
    }
  }, []);

  const logout = useCallback(() => {
    authService.signOut().catch(err => console.error("Auth: Logout failed:", err));
  }, []);

  const can = useCallback((permission: keyof typeof PERMISSIONS): boolean => {
    if (!currentUser) return false;
    return hasPermission(currentUser.role, permission);
  }, [currentUser]);

  const createAccount = useCallback((data: Omit<ManagedAccount, "id" | "createdAt" | "loginCount" | "failedAttempts">): ManagedAccount => {
    const account: ManagedAccount = {
      ...data,
      id: `ACC_${Date.now()}`,
      createdAt: new Date().toISOString().split("T")[0],
      loginCount: 0,
      failedAttempts: 0,
    };
    setAccounts((prev) => [account, ...prev]);

    if (currentUser?.organizationId) {
      supabaseAdmin.inviteUser(data.email, data.role, currentUser.organizationId).catch(err => {
        console.error("Auth: Failed to invite user:", err);
      });
    }

    return account;
  }, [currentUser]);

  const updateAccount = useCallback((id: string, data: Partial<ManagedAccount>) => {
    setAccounts((prev) => prev.map((a) => a.id === id ? { ...a, ...data } : a));

    const updates: any = {};
    if (data.name) updates.full_name = data.name;
    if (data.nameAr !== undefined) updates.full_name_ar = data.nameAr;
    if (data.role) updates.role = data.role;
    if (data.status) updates.status = data.status;
    if (data.department !== undefined) updates.department = data.department;
    if (data.position !== undefined) updates.position = data.position;
    if (data.employeeId !== undefined) updates.employee_id = data.employeeId;

    profileService.updateProfile(id, updates).catch(err => {
      console.error("Auth: Failed to update account:", err);
    });
  }, []);

  const deleteAccount = useCallback((id: string) => {
    setAccounts((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const resetPassword = useCallback((id: string, _newPassword: string) => {
    const account = accounts.find(a => a.id === id);
    if (account) {
      authService.resetPassword(account.email).catch(err => {
        console.error("Auth: Failed to reset password:", err);
      });
    }
  }, [accounts]);

  const setAccountStatus = useCallback((id: string, status: AccountStatus) => {
    setAccounts((prev) => prev.map((a) => a.id === id ? { ...a, status } : a));
    profileService.setProfileStatus(id, status).catch(err => {
      console.error("Auth: Failed to set account status:", err);
    });
  }, []);

  return (
    <AuthContext.Provider value={{
      currentUser,
      isAuthenticated: !!currentUser,
      isLoading,
      login,
      logout,
      can,
      refreshCurrentUser,
      accounts,
      createAccount,
      updateAccount,
      deleteAccount,
      resetPassword,
      setAccountStatus,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
