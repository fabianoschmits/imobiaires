-- Migration 002: Security Hardening, Transactional Agency Creation, Storage RLS, Geo Indexes
-- Non-destructive & transactional

BEGIN;

-- 1. Harden is_admin() with explicit search_path
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT coalesce((auth.jwt() ->> 'email') = 'fabiano.schmits@outlook.com', false);
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, anon;

-- 2. Transactional RPC for creating an agency + initial owner membership
CREATE OR REPLACE FUNCTION public.create_agency_with_owner(
  p_name text,
  p_slug text,
  p_owner_name text DEFAULT '',
  p_creci text DEFAULT '',
  p_phone text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_agency public.agencies%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  INSERT INTO public.agencies (name, slug, owner_name, creci, phone)
  VALUES (p_name, p_slug, coalesce(p_owner_name, ''), coalesce(p_creci, ''), coalesce(p_phone, ''))
  RETURNING * INTO v_agency;

  INSERT INTO public.agency_members (agency_id, user_id, role)
  VALUES (v_agency.id, v_uid, 'owner');

  RETURN to_jsonb(v_agency);
END;
$$;

REVOKE ALL ON FUNCTION public.create_agency_with_owner(text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_agency_with_owner(text, text, text, text, text) TO authenticated;

-- 3. Trigger to prevent changing properties.created_by on UPDATE
CREATE OR REPLACE FUNCTION public.preserve_property_owner()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.created_by := OLD.created_by;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_preserve_property_owner ON public.properties;
CREATE TRIGGER trg_preserve_property_owner
  BEFORE UPDATE ON public.properties
  FOR EACH ROW
  EXECUTE FUNCTION public.preserve_property_owner();

-- 4. Clean up all old/duplicate RLS policies on public tables
DROP POLICY IF EXISTS "Owners can update agency" ON public.agencies;
DROP POLICY IF EXISTS "Users can insert their own agency" ON public.agencies;
DROP POLICY IF EXISTS "agencies_delete_admin" ON public.agencies;
DROP POLICY IF EXISTS "agencies_insert_authenticated" ON public.agencies;
DROP POLICY IF EXISTS "agencies_select_public" ON public.agencies;
DROP POLICY IF EXISTS "agencies_update_member_or_admin" ON public.agencies;
DROP POLICY IF EXISTS "Public read active agencies" ON public.agencies;
DROP POLICY IF EXISTS "Authenticated create agency" ON public.agencies;
DROP POLICY IF EXISTS "Members or admin update agency" ON public.agencies;

CREATE POLICY "agencies_select_public" ON public.agencies
  FOR SELECT USING (status = 'active' OR public.is_admin());
CREATE POLICY "agencies_insert_admin_only" ON public.agencies
  FOR INSERT TO authenticated WITH CHECK (public.is_admin());
CREATE POLICY "agencies_update_member_or_admin" ON public.agencies
  FOR UPDATE TO authenticated
  USING (public.is_admin() OR EXISTS (SELECT 1 FROM public.agency_members m WHERE m.agency_id = id AND m.user_id = auth.uid()))
  WITH CHECK (public.is_admin() OR EXISTS (SELECT 1 FROM public.agency_members m WHERE m.agency_id = id AND m.user_id = auth.uid()));
CREATE POLICY "agencies_delete_admin" ON public.agencies
  FOR DELETE TO authenticated USING (public.is_admin());

-- agency_members
DROP POLICY IF EXISTS "Users can insert own membership" ON public.agency_members;
DROP POLICY IF EXISTS "Users can read own memberships" ON public.agency_members;
DROP POLICY IF EXISTS "agency_members_delete_own_or_admin" ON public.agency_members;
DROP POLICY IF EXISTS "agency_members_insert_authenticated" ON public.agency_members;
DROP POLICY IF EXISTS "Read own memberships or admin" ON public.agency_members;
DROP POLICY IF EXISTS "Insert own membership or admin" ON public.agency_members;

CREATE POLICY "agency_members_select_own_or_admin" ON public.agency_members
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());
CREATE POLICY "agency_members_insert_admin_only" ON public.agency_members
  FOR INSERT TO authenticated WITH CHECK (public.is_admin());
CREATE POLICY "agency_members_update_admin_only" ON public.agency_members
  FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY "agency_members_delete_own_or_admin" ON public.agency_members
  FOR DELETE TO authenticated USING (user_id = auth.uid() OR public.is_admin());

-- properties
DROP POLICY IF EXISTS "Users can delete own properties" ON public.properties;
DROP POLICY IF EXISTS "Users can insert properties" ON public.properties;
DROP POLICY IF EXISTS "Users can update own properties" ON public.properties;
DROP POLICY IF EXISTS "properties_delete_owner_or_admin" ON public.properties;
DROP POLICY IF EXISTS "properties_insert_authenticated" ON public.properties;
DROP POLICY IF EXISTS "properties_select_published_or_owner_or_admin" ON public.properties;
DROP POLICY IF EXISTS "properties_update_owner_or_admin" ON public.properties;
DROP POLICY IF EXISTS "Public read published properties" ON public.properties;
DROP POLICY IF EXISTS "Authenticated insert property" ON public.properties;
DROP POLICY IF EXISTS "Owner or admin update property" ON public.properties;
DROP POLICY IF EXISTS "Owner or admin delete property" ON public.properties;

CREATE POLICY "properties_select_public_or_owner_or_admin" ON public.properties
  FOR SELECT USING (status = 'published' OR created_by = auth.uid() OR public.is_admin());
CREATE POLICY "properties_insert_owner_or_admin" ON public.properties
  FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid() OR public.is_admin());
CREATE POLICY "properties_update_owner_or_admin" ON public.properties
  FOR UPDATE TO authenticated
  USING (created_by = auth.uid() OR public.is_admin())
  WITH CHECK (created_by = auth.uid() OR public.is_admin());
CREATE POLICY "properties_delete_owner_or_admin" ON public.properties
  FOR DELETE TO authenticated USING (created_by = auth.uid() OR public.is_admin());

-- offers
DROP POLICY IF EXISTS "Agency members can manage offers" ON public.offers;
DROP POLICY IF EXISTS "Public read published offers" ON public.offers;
DROP POLICY IF EXISTS "offers_select_public" ON public.offers;
DROP POLICY IF EXISTS "offers_all_member_or_admin" ON public.offers;

CREATE POLICY "offers_select_public_or_member_or_admin" ON public.offers
  FOR SELECT USING (
    status = 'published'
    OR public.is_admin()
    OR EXISTS (SELECT 1 FROM public.agency_members m WHERE m.agency_id = offers.agency_id AND m.user_id = auth.uid())
  );
CREATE POLICY "offers_insert_member_or_admin" ON public.offers
  FOR INSERT TO authenticated WITH CHECK (
    public.is_admin()
    OR EXISTS (SELECT 1 FROM public.agency_members m WHERE m.agency_id = offers.agency_id AND m.user_id = auth.uid())
  );
CREATE POLICY "offers_update_member_or_admin" ON public.offers
  FOR UPDATE TO authenticated
  USING (public.is_admin() OR EXISTS (SELECT 1 FROM public.agency_members m WHERE m.agency_id = offers.agency_id AND m.user_id = auth.uid()))
  WITH CHECK (public.is_admin() OR EXISTS (SELECT 1 FROM public.agency_members m WHERE m.agency_id = offers.agency_id AND m.user_id = auth.uid()));
CREATE POLICY "offers_delete_member_or_admin" ON public.offers
  FOR DELETE TO authenticated
  USING (public.is_admin() OR EXISTS (SELECT 1 FROM public.agency_members m WHERE m.agency_id = offers.agency_id AND m.user_id = auth.uid()));

-- 5. Storage policies on storage.objects
DROP POLICY IF EXISTS "Authenticated delete property photos" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated upload property photos" ON storage.objects;
DROP POLICY IF EXISTS "Public read property photos" ON storage.objects;

CREATE POLICY "Public read property photos" ON storage.objects
  FOR SELECT USING (bucket_id = 'property-photos');

CREATE POLICY "Authenticated upload own property photos" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'property-photos'
    AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin())
  );

CREATE POLICY "Authenticated delete own property photos" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'property-photos'
    AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin())
  );

-- 6. Scalability & Ref Code Indexes
CREATE UNIQUE INDEX IF NOT EXISTS idx_properties_ref_code ON public.properties(ref_code) WHERE ref_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_properties_status_lat_lng ON public.properties(status, lat, lng);
CREATE INDEX IF NOT EXISTS idx_properties_district ON public.properties(district);

COMMIT;

