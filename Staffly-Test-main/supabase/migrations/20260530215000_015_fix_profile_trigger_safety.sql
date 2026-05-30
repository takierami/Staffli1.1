/*
  # 015 — Fix profile trigger safety & super_admin self-read policy

  ## Problems fixed

  ### BUG 10 — handle_new_user trigger: silent UUID cast failure
  The `(NEW.raw_user_meta_data->>'organization_id')::UUID` cast throws a PostgreSQL
  exception when the value is present but invalid (e.g. a malformed UUID string from
  a bad invite link). This aborted the entire user INSERT, leaving `auth.users` without
  a corresponding `public.profiles` row and making the user permanently locked out.

  Fix: Wrap the INSERT in a BEGIN…EXCEPTION block.
    - If `organization_id` is a valid UUID → inserted as-is.
    - If `organization_id` is NULL (not provided) → NULL inserted (fine for super_admin).
    - If `organization_id` is an invalid string → caught, UUID cast skipped, inserted as NULL
      (user can be assigned an org later by a super_admin).

  ### Missing RLS policy — super_admin profile self-read
  A super_admin user has no `organization_id`. The existing org-scoped RLS policies
  did not include a fallback for users with NULL org_id, which could prevent a super_admin
  from reading their own profile during `loadUserProfile()` in AuthContext.

  Fix: Add an explicit `SELECT` policy: "Users can always read their own profile row"
  using `auth.uid() = id`. This is narrower and safer than the org-scoped policy.
*/

-- ============================================================
-- BUG 10 FIX: Safe handle_new_user with exception handling
-- ============================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  v_org_id UUID;
BEGIN
  -- Safely cast organization_id — return NULL if missing or malformed
  BEGIN
    v_org_id := (NEW.raw_user_meta_data->>'organization_id')::UUID;
  EXCEPTION WHEN OTHERS THEN
    v_org_id := NULL;
    RAISE WARNING 'handle_new_user: invalid organization_id for user %, defaulting to NULL. Error: %',
      NEW.id, SQLERRM;
  END;

  INSERT INTO public.profiles (id, email, full_name, role, organization_id)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    COALESCE(NEW.raw_user_meta_data->>'role', 'employee'),
    v_org_id
  )
  ON CONFLICT (id) DO NOTHING;  -- Idempotent: skip if profile already exists

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Last-resort: never fail the auth.users insert because of a profile issue.
  -- Log it and return so the user account is created even if the profile isn't.
  RAISE WARNING 'handle_new_user: unexpected error for user %. Profile NOT created. Error: %',
    NEW.id, SQLERRM;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Re-create the trigger (DROP+CREATE to ensure updated function is used)
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ============================================================
-- Missing RLS policy: every authenticated user can read their
-- own profile row regardless of organization membership.
-- This is critical for super_admin users with NULL org_id.
-- ============================================================

-- Drop the policy first to make this migration idempotent
DROP POLICY IF EXISTS "Users can read own profile" ON public.profiles;

CREATE POLICY "Users can read own profile"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

-- Also ensure super_admin can UPDATE their own profile (e.g. avatar, name)
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;

CREATE POLICY "Users can update own profile"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);
