-- Execute ONLY AFTER the new frontend is approved, merged and deployed.
-- Keeps sale/rent offers independent after the compatibility constraint is removed.
BEGIN;
ALTER TABLE public.offers DROP CONSTRAINT IF EXISTS offers_legacy_property_agency_key;
CREATE OR REPLACE FUNCTION public.upsert_manual_offer(p_property_id text,p_agency_id uuid,p_deal_type text,p_price numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE o public.offers%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR NOT(public.is_admin() OR EXISTS(SELECT 1 FROM public.agency_members WHERE user_id=auth.uid() AND agency_id=p_agency_id)) THEN RAISE EXCEPTION 'Not authorized for agency';END IF;
 IF p_deal_type NOT IN('Venda','Aluguel') OR p_price IS NULL OR p_price<=0 THEN RAISE EXCEPTION 'Invalid manual offer';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.properties WHERE id=p_property_id AND (status='published' OR created_by=auth.uid() OR public.is_admin())) THEN RAISE EXCEPTION 'Property not available';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_property_id||p_agency_id::text,0));
 IF EXISTS(SELECT 1 FROM public.offers WHERE property_id=p_property_id AND agency_id=p_agency_id AND origin='imported') THEN RAISE EXCEPTION 'Imported offers must be managed through Sync';END IF;
 SELECT * INTO o FROM public.offers WHERE property_id=p_property_id AND agency_id=p_agency_id AND origin='manual' AND deal_type=p_deal_type FOR UPDATE;
 IF o.id IS NULL THEN
  INSERT INTO public.offers(property_id,agency_id,deal_type,price,status,origin) VALUES(p_property_id,p_agency_id,p_deal_type,p_price,'published','manual') RETURNING * INTO o;
 ELSE
  UPDATE public.offers SET deal_type=p_deal_type,price=p_price,status='published' WHERE id=o.id RETURNING * INTO o;
 END IF;RETURN to_jsonb(o);
END $$;
REVOKE ALL ON FUNCTION public.upsert_manual_offer(text,uuid,text,numeric) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.upsert_manual_offer(text,uuid,text,numeric) TO authenticated;
COMMIT;
