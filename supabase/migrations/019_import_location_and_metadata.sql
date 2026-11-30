BEGIN;
CREATE TABLE public.import_worker_state(
 id boolean PRIMARY KEY DEFAULT true CHECK(id),lease_owner uuid,lease_expires_at timestamptz,
 api_day date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,api_requests integer NOT NULL DEFAULT 0
);
INSERT INTO public.import_worker_state(id) VALUES(true);
ALTER TABLE public.import_worker_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.import_worker_state FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.import_worker_state TO service_role;
CREATE FUNCTION public.acquire_import_lease(p_owner uuid,p_seconds integer DEFAULT 300) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Backend only';END IF;
 UPDATE public.import_worker_state SET lease_owner=p_owner,lease_expires_at=now()+make_interval(secs=>least(greatest(p_seconds,60),600)) WHERE id AND (lease_owner=p_owner OR lease_owner IS NULL OR lease_expires_at<now());
 RETURN FOUND;
END $$;
CREATE FUNCTION public.release_import_lease(p_owner uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Backend only';END IF;
 UPDATE public.import_worker_state SET lease_owner=NULL,lease_expires_at=NULL WHERE id AND lease_owner=p_owner;RETURN FOUND;
END $$;
CREATE FUNCTION public.reserve_geocoding_requests(p_count integer DEFAULT 1,p_limit integer DEFAULT 400) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE today date:=(now() AT TIME ZONE 'UTC')::date;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Backend only';END IF;
 IF p_count<>1 OR p_limit NOT BETWEEN 1 AND 400 THEN RAISE EXCEPTION 'Invalid quota';END IF;
 UPDATE public.import_worker_state SET api_day=today,api_requests=CASE WHEN api_day=today THEN api_requests+1 ELSE 1 END WHERE id AND (api_day<>today OR api_requests<p_limit);RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.acquire_import_lease(uuid,integer),public.release_import_lease(uuid),public.reserve_geocoding_requests(integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_import_lease(uuid,integer),public.release_import_lease(uuid),public.reserve_geocoding_requests(integer,integer) TO service_role;

CREATE FUNCTION public.mark_import_duplicate_check(p_property_id text,p_success boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Backend only';END IF;
 UPDATE public.properties SET metadata=metadata||jsonb_build_object('duplicateCheck',CASE WHEN p_success THEN 'complete' ELSE 'failed' END,'duplicateCheckCompletedAt',now()) WHERE id=p_property_id AND origin='imported';
END $$;
REVOKE ALL ON FUNCTION public.mark_import_duplicate_check(text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mark_import_duplicate_check(text,boolean) TO service_role;

-- Every sync writes staging first; only the centralized post-dedup publisher
-- can make a newly collected offer public, irrespective of the input flag.
ALTER FUNCTION public.sync_external_listing(text,uuid,jsonb,boolean) RENAME TO sync_external_listing_legacy_v1;
REVOKE ALL ON FUNCTION public.sync_external_listing_legacy_v1(text,uuid,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.sync_external_listing(p_source_id text,p_run_id uuid,p_data jsonb,p_publish boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE result jsonb;v jsonb;data jsonb:=p_data;pid text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Backend only';END IF;
 IF nullif(trim(data->>'title'),'') IS NULL THEN data:=data||jsonb_build_object('title',coalesce(nullif(data->>'propertyType',''),'Imóvel')||' em Venâncio Aires');END IF;
 IF NOT coalesce(public.sync_point_in_municipality((data->>'latitude')::float8,(data->>'longitude')::float8),false) OR coalesce(data->>'locationPrecision','unknown')='unknown' THEN
  data:=data||'{"latitude":null,"longitude":null,"locationPrecision":"unknown"}'::jsonb;
 END IF;
 result:=public.sync_external_listing_legacy_v1(p_source_id,p_run_id,data,false);pid:=result->>'property_id';
 UPDATE public.properties SET metadata=metadata||'{"duplicateCheck":"pending"}'::jsonb WHERE id=pid AND origin='imported';
 v:=public.import_publication_check(pid);
 IF NOT (v->>'eligible')::boolean THEN
  UPDATE public.properties SET status=CASE WHEN status='published' THEN 'import_staged' ELSE status END WHERE id=pid AND origin='imported';
  UPDATE public.offers SET status='import_staged' WHERE property_id=pid AND origin='imported' AND status='published';
 END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.sync_external_listing(text,uuid,jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sync_external_listing(text,uuid,jsonb,boolean) TO service_role;

-- Keep previously reviewed status visible while failed/unperformed duplicate
-- checks block *new* publication. Worker failure can never mean no duplicate.
DO $patch$ DECLARE def text;BEGIN
 SELECT pg_get_functiondef('public.import_publication_check(text)'::regprocedure) INTO def;
 def:=replace(def,'p.metadata->>''duplicateCheck''=''failed''','p.metadata->>''duplicateCheck'' IN(''failed'',''pending'')');EXECUTE def;
END $patch$;

ALTER TABLE public.geocoding_queue DROP CONSTRAINT geocoding_queue_status_check;
ALTER TABLE public.geocoding_queue ADD CONSTRAINT geocoding_queue_status_check CHECK(status IN('pending','done','failed','insufficient','not_found','temporary_error','quota'));
-- Old negative cache entries used a different precision/query contract.
UPDATE public.geocoding_cache SET expires_at=now() WHERE status='not_found' OR precision IN('street','district','unknown');
UPDATE public.geocoding_queue SET status='pending',next_attempt_at=now(),last_error=NULL WHERE status IN('pending','failed');

CREATE FUNCTION public.import_v2_metrics() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT public.is_admin() AND auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Admin/backend only';END IF;
 RETURN jsonb_build_object(
 'imported',(SELECT count(*) FROM public.properties WHERE origin='imported'),
 'published',(SELECT count(*) FROM public.properties WHERE origin='imported' AND status='published'),
 'review',(SELECT count(*) FROM public.properties WHERE origin='imported' AND status='import_staged'),
 'unavailable',(SELECT count(*) FROM public.properties WHERE origin='imported' AND status='inactive'),
 'locations',(SELECT jsonb_object_agg(k,n) FROM (SELECT location_precision k,count(*) n FROM public.properties WHERE origin='imported' GROUP BY location_precision)x),
 'sale',(SELECT count(*) FROM public.offers WHERE origin='imported' AND deal_type='Venda'),
 'rent',(SELECT count(*) FROM public.offers WHERE origin='imported' AND deal_type='Aluguel'),
 'api_requests',(SELECT api_requests FROM public.import_worker_state WHERE id),
 'api_day',(SELECT api_day FROM public.import_worker_state WHERE id));
END $$;
REVOKE ALL ON FUNCTION public.import_v2_metrics() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.import_v2_metrics() TO authenticated,service_role;

CREATE FUNCTION public.get_public_price_history(p_property_id text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('offer_id',x.offer_id,'deal_type',x.deal_type,'old_price',x.old_price,'new_price',x.new_price,'recorded_at',x.recorded_at) ORDER BY x.recorded_at DESC),'[]') FROM (
 SELECT h.* FROM public.price_history h JOIN public.offers o ON o.id=h.offer_id JOIN public.properties p ON p.id=o.property_id
 WHERE p.id=p_property_id AND p.status='published' AND o.status='published' AND h.old_price IS DISTINCT FROM h.new_price ORDER BY h.recorded_at DESC LIMIT 50
 ) x;
$$;
REVOKE ALL ON FUNCTION public.get_public_price_history(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_price_history(text) TO anon,authenticated,service_role;

DO $patch$ DECLARE def text;BEGIN
 SELECT pg_get_functiondef('public.import_review_queue(text,text,text,integer)'::regprocedure) INTO def;
 def:=regexp_replace(def,'WHERE p_status<>''issues'' OR nullif.*?\n \), page AS','WHERE p_status<>''issues'' OR NOT (public.import_publication_check(p.id)->>''eligible'')::boolean' || E'\n ), page AS','s');
 EXECUTE def;
END $patch$;
COMMIT;
