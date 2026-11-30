BEGIN;
-- Both admin location editors must keep the same protected snapshot current.
CREATE OR REPLACE FUNCTION public.review_import_location(p_property_id text,p_lat double precision DEFAULT NULL,p_lng double precision DEFAULT NULL,p_retry boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.properties%ROWTYPE;review jsonb;fields jsonb;
BEGIN
 IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin only';END IF;
 SELECT * INTO p FROM public.properties WHERE id=p_property_id AND origin='imported' FOR UPDATE;
 IF p.id IS NULL THEN RAISE EXCEPTION 'Imported property required';END IF;
 review:=coalesce(p.metadata->'admin_review','{}'::jsonb);
 fields:=coalesce(review->'fields','{}'::jsonb);
 IF p_retry THEN
  fields:=fields-ARRAY['lat','lng','location_precision','location_provider','location_locked'];
  UPDATE public.properties SET location_locked=false,metadata=metadata||jsonb_build_object('admin_review',review||jsonb_build_object('fields',fields,'reviewed_at',now(),'reviewed_by',auth.uid())) WHERE id=p.id;
  INSERT INTO public.geocoding_queue(property_id,address_hash) VALUES(p.id,'retry') ON CONFLICT(property_id) DO UPDATE SET status='pending',next_attempt_at=now(),attempts=0,last_error=NULL;
 ELSE
  IF NOT public.sync_point_in_municipality(p_lat,p_lng) THEN RAISE EXCEPTION 'O marcador deve ficar dentro de Venâncio Aires';END IF;
  fields:=fields||jsonb_build_object('lat',p_lat,'lng',p_lng,'location_precision','manual','location_provider','admin','location_locked',true);
  UPDATE public.properties SET lat=p_lat,lng=p_lng,location_precision='manual',location_provider='admin',location_locked=true,
   metadata=metadata||jsonb_build_object('admin_review',review||jsonb_build_object('fields',fields,'reviewed_at',now(),'reviewed_by',auth.uid())) WHERE id=p.id;
  UPDATE public.geocoding_queue SET status='done',last_error=NULL WHERE property_id=p.id;
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.review_import_location(text,float8,float8,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.review_import_location(text,float8,float8,boolean) TO authenticated;
COMMIT;
