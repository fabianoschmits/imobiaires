-- Migration 006: Drop duplicate agency_members update policy; update create_property_with_offer to auto-generate UUID
BEGIN;

-- 1. Drop the older duplicate update policy on agency_members
--    (keeps "agency_members_update_admin_only")
DROP POLICY IF EXISTS "agency_members_update_admin" ON public.agency_members;

-- 2. Replace create_property_with_offer RPC to auto-generate property UUID
--    (removes the p_id parameter so callers don't need to supply it)
DROP FUNCTION IF EXISTS public.create_property_with_offer(
  text, text, text, text, text, double precision, double precision, double precision, uuid, numeric,
  double precision, double precision, integer, text, text, jsonb, text, jsonb
);

CREATE OR REPLACE FUNCTION public.create_property_with_offer(
  p_title        text,
  p_type         text,
  p_deal         text,
  p_district     text,
  p_area         double precision,
  p_lat          double precision,
  p_lng          double precision,
  p_agency_id    uuid,
  p_price        numeric,
  p_front        double precision DEFAULT 0,
  p_depth        double precision DEFAULT 0,
  p_beds         integer          DEFAULT 0,
  p_description  text             DEFAULT '',
  p_address      text             DEFAULT '',
  p_points       jsonb            DEFAULT '[]'::jsonb,
  p_photo_url    text             DEFAULT '',
  p_photos       jsonb            DEFAULT '[]'::jsonb,
  p_status       text             DEFAULT 'published'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_prop  public.properties%ROWTYPE;
  v_id    uuid := gen_random_uuid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.agency_members m
      WHERE m.agency_id = p_agency_id AND m.user_id = v_uid
    )
  ) THEN
    RAISE EXCEPTION 'Not authorized for this agency';
  END IF;

  INSERT INTO public.properties (
    id, title, type, deal, district, area, front, depth, beds, description, address,
    lat, lng, points, photo_url, photos, status, created_by
  ) VALUES (
    v_id,
    p_title, p_type, p_deal, p_district, p_area,
    COALESCE(p_front, 0), COALESCE(p_depth, 0), COALESCE(p_beds, 0),
    COALESCE(p_description, ''), COALESCE(p_address, ''),
    p_lat, p_lng,
    COALESCE(p_points, '[]'::jsonb),
    COALESCE(p_photo_url, ''), COALESCE(p_photos, '[]'::jsonb),
    COALESCE(p_status, 'published'),
    v_uid
  )
  RETURNING * INTO v_prop;

  IF p_price > 0 AND p_agency_id IS NOT NULL THEN
    INSERT INTO public.offers (property_id, agency_id, deal_type, price, status)
    VALUES (v_prop.id, p_agency_id, p_deal, p_price, 'published');
  END IF;

  RETURN to_jsonb(v_prop);
END;
$$;

REVOKE ALL ON FUNCTION public.create_property_with_offer(
  text, text, text, text, double precision, double precision, double precision, uuid, numeric,
  double precision, double precision, integer, text, text, jsonb, text, jsonb, text
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_property_with_offer(
  text, text, text, text, double precision, double precision, double precision, uuid, numeric,
  double precision, double precision, integer, text, text, jsonb, text, jsonb, text
) TO authenticated;

COMMIT;

