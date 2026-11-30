BEGIN;
CREATE FUNCTION public.sync_point_in_municipality(p_lat float8,p_lng float8) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE polygons jsonb:='[[[-52.2988,-29.6746],[-52.2601,-29.7024],[-52.21,-29.6664],[-52.172,-29.677],[-52.1563,-29.7045],[-52.1204,-29.7238],[-52.058,-29.7263],[-52.0374,-29.7038],[-51.9622,-29.7347],[-51.943,-29.7586],[-51.9542,-29.7128],[-51.9823,-29.6605],[-51.9699,-29.6336],[-52.0093,-29.6246],[-52.0329,-29.5955],[-52.1012,-29.5485],[-52.1482,-29.5645],[-52.1675,-29.5455],[-52.1558,-29.4769],[-52.2184,-29.4553],[-52.2322,-29.4567],[-52.315,-29.3924],[-52.3772,-29.3581],[-52.4434,-29.3464],[-52.4623,-29.374],[-52.4348,-29.3783],[-52.3905,-29.3754],[-52.353,-29.4289],[-52.3568,-29.4645],[-52.3314,-29.5179],[-52.3144,-29.6658],[-52.2988,-29.6746]]]'::jsonb; ring jsonb; i integer;j integer;n integer;xi float8;yi float8;xj float8;yj float8;inside boolean;outer_inside boolean:=false;ring_index integer:=0;
BEGIN
 IF p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 THEN RETURN false;END IF;
 FOR ring IN SELECT value FROM jsonb_array_elements(polygons) LOOP
  inside:=false;n:=jsonb_array_length(ring);j:=n-1;
  FOR i IN 0..n-1 LOOP
   xi:=(ring->i->>0)::float8;yi:=(ring->i->>1)::float8;xj:=(ring->j->>0)::float8;yj:=(ring->j->>1)::float8;
   IF (yi>p_lat)<>(yj>p_lat) THEN IF p_lng<(xj-xi)*(p_lat-yi)/(yj-yi)+xi THEN inside:=NOT inside;END IF;END IF;j:=i;
  END LOOP;
  IF ring_index=0 THEN outer_inside:=inside;ELSIF inside THEN RETURN false;END IF;ring_index:=ring_index+1;
 END LOOP;RETURN outer_inside;
END $$;
REVOKE ALL ON FUNCTION public.sync_point_in_municipality(float8,float8) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_point_in_municipality(float8,float8) TO authenticated,service_role;
CREATE FUNCTION public.guard_import_location() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.origin='imported' THEN
  IF (NEW.lat IS NULL)<>(NEW.lng IS NULL) THEN RAISE EXCEPTION 'Coordinate pair required';END IF;
  IF NEW.lat IS NOT NULL AND NOT public.sync_point_in_municipality(NEW.lat,NEW.lng) THEN RAISE EXCEPTION 'Outside IBGE municipal boundary';END IF;
 END IF;RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_import_location() FROM PUBLIC;
CREATE TRIGGER sync_location_boundary BEFORE INSERT OR UPDATE OF lat,lng ON public.properties FOR EACH ROW EXECUTE FUNCTION public.guard_import_location();
CREATE FUNCTION public.sync_external_listings(p_source_id text,p_run_id uuid,p_listings jsonb,p_publish boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE item jsonb;results jsonb:='[]'::jsonb;result jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Backend only';END IF;
 IF jsonb_typeof(p_listings)<>'array' OR jsonb_array_length(p_listings)>50 THEN RAISE EXCEPTION 'Batch must contain at most 50 listings';END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_listings) LOOP
  BEGIN result:=public.sync_external_listing(p_source_id,p_run_id,item,p_publish);
   results:=results||jsonb_build_array(result||jsonb_build_object('externalId',item->>'externalId'));
  EXCEPTION WHEN OTHERS THEN
   INSERT INTO public.import_errors(run_id,source_id,source_url,error_type,message) VALUES(p_run_id,p_source_id,item->>'sourceUrl','import',left(SQLERRM,400));
   results:=results||jsonb_build_array(jsonb_build_object('externalId',item->>'externalId','error',left(SQLERRM,400)));
  END;
 END LOOP;RETURN results;
END $$;
REVOKE ALL ON FUNCTION public.sync_external_listings(text,uuid,jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sync_external_listings(text,uuid,jsonb,boolean) TO service_role;
-- Claim queue entries atomically, recovering abandoned workers without pretending completion.
CREATE FUNCTION public.claim_import_requests(p_source text DEFAULT NULL,p_geocode_only boolean DEFAULT false)
RETURNS SETOF public.import_requests LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Backend only';END IF;
 UPDATE public.import_requests SET status='queued',started_at=NULL WHERE status='processing' AND started_at<now()-interval '6 hours';
 RETURN QUERY UPDATE public.import_requests r SET status='processing',started_at=now() WHERE r.id IN(
  SELECT id FROM public.import_requests WHERE status='queued' AND (p_source IS NULL OR source_id=p_source) AND (NOT p_geocode_only OR kind='geocode') ORDER BY requested_at FOR UPDATE SKIP LOCKED LIMIT 20
 ) RETURNING r.*;
END $$;
REVOKE ALL ON FUNCTION public.claim_import_requests(text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_import_requests(text,boolean) TO service_role;
COMMIT;