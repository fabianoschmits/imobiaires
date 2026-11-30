BEGIN;
CREATE FUNCTION public.public_agency_counts() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM (SELECT a.id AS agency_id,count(DISTINCT p.id) AS properties,count(DISTINCT o.id) FILTER(WHERE o.deal_type='Venda') AS sale,count(DISTINCT o.id) FILTER(WHERE o.deal_type='Aluguel') AS rent FROM public.agencies a JOIN public.import_sources s ON s.agency_id=a.id AND s.enabled LEFT JOIN public.offers o ON o.agency_id=a.id AND o.status='published' LEFT JOIN public.properties p ON p.id=o.property_id AND p.status='published' AND NOT p.is_demo WHERE a.status='active' AND NOT a.is_demo AND s.id IN('imobiliaria-venancio','urbaniza','hs','weber') GROUP BY a.id)x;
$$;
REVOKE ALL ON FUNCTION public.public_agency_counts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_agency_counts() TO anon,authenticated;
CREATE FUNCTION public.get_agency_team(p_agency_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT public.has_agency_role(p_agency_id) THEN RAISE EXCEPTION 'Not authorized';END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id',m.user_id,'role',m.role,'active',m.active,'created_at',m.created_at,'user_name',u.raw_user_meta_data->>'name')),'[]') FROM public.agency_members m JOIN auth.users u ON u.id=m.user_id WHERE m.agency_id=p_agency_id);
END $$;
CREATE FUNCTION public.get_agency_sync_history(p_agency_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT public.has_agency_role(p_agency_id) THEN RAISE EXCEPTION 'Not authorized';END IF;
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM (SELECT r.status,r.started_at,r.finished_at,r.imported_count,r.updated_count,r.error_count FROM public.import_runs r JOIN public.import_sources s ON s.id=r.source_id WHERE s.agency_id=p_agency_id ORDER BY r.started_at DESC LIMIT 10)x);
END $$;
CREATE FUNCTION public.request_agency_sync(p_agency_id uuid,p_profiles_only boolean DEFAULT false) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE sid text;rid uuid;kind_value text:=CASE WHEN p_profiles_only THEN 'agency_profiles' ELSE 'sync' END;
BEGIN
 IF NOT public.has_agency_role(p_agency_id,ARRAY['owner','manager','broker']) OR (p_profiles_only AND NOT public.is_admin()) THEN RAISE EXCEPTION 'Not authorized';END IF;
 SELECT id INTO sid FROM public.import_sources WHERE agency_id=p_agency_id AND enabled;
 IF sid IS NULL THEN RAISE EXCEPTION 'No active import source';END IF;
 SELECT id INTO rid FROM public.import_requests WHERE source_id=sid AND kind=kind_value AND status IN('queued','processing');IF rid IS NOT NULL THEN RETURN rid;END IF;
 IF EXISTS(SELECT 1 FROM public.import_requests WHERE source_id=sid AND kind=kind_value AND requested_at>now()-interval '1 hour') THEN RAISE EXCEPTION 'Aguarde uma hora entre solicitações';END IF;
 INSERT INTO public.import_requests(source_id,kind,requested_by) VALUES(sid,kind_value,auth.uid()) RETURNING id INTO rid;RETURN rid;
END $$;
CREATE OR REPLACE FUNCTION public.claim_import_requests(p_source text DEFAULT NULL,p_geocode_only boolean DEFAULT false,p_agency_profiles_only boolean DEFAULT false)
RETURNS SETOF public.import_requests LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Backend only';END IF;
 UPDATE public.import_requests SET status='queued',started_at=NULL WHERE status='processing' AND started_at<now()-interval '6 hours';
 RETURN QUERY UPDATE public.import_requests r SET status='processing',started_at=now() WHERE r.id IN(
 SELECT id FROM public.import_requests WHERE status='queued' AND (p_source IS NULL OR source_id=p_source)
 AND (NOT p_geocode_only OR kind='geocode') AND (NOT p_agency_profiles_only OR kind='agency_profiles') ORDER BY requested_at FOR UPDATE SKIP LOCKED LIMIT 20) RETURNING r.*;
END $$;
DROP FUNCTION public.claim_import_requests(text,boolean);
REVOKE ALL ON FUNCTION public.claim_import_requests(text,boolean,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_import_requests(text,boolean,boolean) TO service_role;
CREATE FUNCTION public.edit_agency_manual_offer(p_agency_id uuid,p_offer_id uuid,p_price numeric,p_source_url text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT public.has_agency_role(p_agency_id,ARRAY['owner','manager','broker']) THEN RAISE EXCEPTION 'Not authorized';END IF;
 IF p_price IS NULL OR p_price<=0 THEN RAISE EXCEPTION 'Invalid price';END IF;
 IF p_source_url IS NOT NULL AND (p_source_url!~'^https?://[a-zA-Z0-9]' OR p_source_url~'(?i)(localhost|127\.|192\.168\.|10\.|169\.254\.|@)') THEN RAISE EXCEPTION 'Invalid official URL';END IF;
 UPDATE public.offers SET price=p_price,source_url=p_source_url WHERE id=p_offer_id AND agency_id=p_agency_id AND origin='manual';IF NOT FOUND THEN RAISE EXCEPTION 'Manual offer not available';END IF;
END $$;
DO $$DECLARE f record;BEGIN FOR f IN SELECT oid::regprocedure sig FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN('get_agency_team','get_agency_sync_history','request_agency_sync','edit_agency_manual_offer') LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon',f.sig);EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',f.sig);END LOOP;END $$;
COMMIT;
