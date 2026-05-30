import { RouterProvider } from "react-router";
import { router } from "./routes";
import { AuthProvider } from "./context/AuthContext";
import { AppProvider } from "./context/AppContext";
import { Toaster } from "sonner";

/**
 * BUG 6 FIX: Provider order corrected.
 *
 * BEFORE (broken):
 *   <AppProvider>         ← mounts first, fires loadInitialData immediately
 *     <AuthProvider>      ← auth session not yet established
 *
 * AFTER (correct):
 *   <AuthProvider>        ← establishes session first
 *     <AppProvider>       ← data loading can now react to authenticated state
 *
 * AppContext's loadInitialData checks supabase.auth.getUser() at mount time.
 * With AuthProvider wrapping it, by the time AppProvider mounts the Supabase
 * client has already resolved the session from storage, so getUser() returns
 * the authenticated user and data loading proceeds correctly.
 */
export default function App() {
  return (
    <AuthProvider>
      <AppProvider>
        <Toaster position="top-right" richColors />
        <RouterProvider router={router} />
      </AppProvider>
    </AuthProvider>
  );
}