-- Migration 003: Clean up all old/duplicate policies on offers
DROP POLICY IF EXISTS "Agency members can manage offers" ON public.offers;
DROP POLICY IF EXISTS "Public read published offers" ON public.offers;
DROP POLICY IF EXISTS "offers_select_public" ON public.offers;
DROP POLICY IF EXISTS "offers_select_public_or_member_or_admin" ON public.offers;
DROP POLICY IF EXISTS "offers_insert_member_or_admin" ON public.offers;
DROP POLICY IF EXISTS "offers_update_member_or_admin" ON public.offers;
DROP POLICY IF EXISTS "offers_delete_member_or_admin" ON public.offers;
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

