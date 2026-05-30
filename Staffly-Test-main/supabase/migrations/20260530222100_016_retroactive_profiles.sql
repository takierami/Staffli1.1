/*
  # 016 — Retroactive Profile Creation for Existing Auth Users

  This migration fixes "zombie" accounts. If a user was created in `auth.users` 
  before the `handle_new_user` trigger was fixed in migration 015, they will not 
  have a corresponding row in `public.profiles`. 
  
  This lack of a profile causes an infinite loading loop followed by a silent 
  sign-out when they attempt to log in.

  This script finds any user in `auth.users` that is missing from `public.profiles` 
  and creates their profile, allowing them to log in successfully and be routed 
  to their respective dashboards.
*/

DO $$
DECLARE
  rec RECORD;
  v_org_id UUID;
BEGIN
  FOR rec IN 
    SELECT au.id, au.email, au.raw_user_meta_data
    FROM auth.users au
    LEFT JOIN public.profiles p ON au.id = p.id
    WHERE p.id IS NULL
  LOOP
    -- Safely try to cast organization_id, fallback to NULL if invalid
    BEGIN
      v_org_id := (rec.raw_user_meta_data->>'organization_id')::UUID;
    EXCEPTION WHEN OTHERS THEN
      v_org_id := NULL;
    END;

    INSERT INTO public.profiles (id, email, full_name, role, organization_id)
    VALUES (
      rec.id, 
      rec.email, 
      COALESCE(rec.raw_user_meta_data->>'full_name', split_part(rec.email, '@', 1)),
      COALESCE(rec.raw_user_meta_data->>'role', 'employee'),
      v_org_id
    );
  END LOOP;
END;
$$;
