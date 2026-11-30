BEGIN;
-- Parsed but invalid data is still evidence that the listing was seen. Do not
-- count it as disappearance, and never leave an older valid version public.
CREATE FUNCTION public.record_import_rejected_listing(p_source_id text,p_run_id uuid,p_data jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE l public.external_listings%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Backend only';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.import_runs WHERE id=p_run_id AND source_id=p_source_id AND status='running') THEN RAISE EXCEPTION 'Invalid run';END IF;
 SELECT * INTO l FROM public.external_listings WHERE source_id=p_source_id AND external_id=p_data->>'externalId' FOR UPDATE;
 IF l.id IS NULL OR NOT EXISTS(SELECT 1 FROM public.properties WHERE id=l.property_id AND origin='imported') THEN RETURN;END IF;
 UPDATE public.external_listings SET normalized_data=p_data,last_seen_at=now(),last_successful_run_id=p_run_id,consecutive_missing_runs=0,status=CASE WHEN p_data->>'status' IN('active','sold','rented','inactive') THEN p_data->>'status' ELSE status END WHERE id=l.id;
 UPDATE public.properties SET status='import_staged',metadata=metadata||jsonb_build_object('cityConfirmed',coalesce((p_data->>'cityConfirmed')::boolean,false),'municipalityConflict',coalesce((p_data->>'municipalityConflict')::boolean,false),'municipalityConflictCity',p_data->>'municipalityConflictCity') WHERE id=l.property_id AND origin='imported';
 UPDATE public.offers SET status='import_staged' WHERE property_id=l.property_id AND origin='imported' AND status='published';
END $$;
REVOKE ALL ON FUNCTION public.record_import_rejected_listing(text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_import_rejected_listing(text,uuid,jsonb) TO service_role;

DO $patch$ DECLARE def text;BEGIN
 SELECT pg_get_functiondef('public.sync_external_listing(text,uuid,jsonb,boolean)'::regprocedure) INTO def;
 def:=replace(def,'v:=public.import_publication_check(pid);',
 'UPDATE public.offers SET status=''inactive'' WHERE external_listing_id=(result->>''listing_id'')::uuid AND origin=''imported'' AND data->''dealStatuses''->>deal_type IN(''sold'',''rented'',''inactive'');
 v:=public.import_publication_check(pid);');EXECUTE def;
END $patch$;
COMMIT;
