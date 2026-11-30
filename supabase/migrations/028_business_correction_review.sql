BEGIN;
-- Extend only the documented public contact facts; private provenance stays in agency_profile_state.
DO $$DECLARE d text;BEGIN
 SELECT pg_get_functiondef('public.apply_agency_profile(uuid,jsonb)'::regprocedure) INTO d;
 d:=replace(d,'''public_phones'',''public_emails'',''source_urls'',''collected_at''','''public_phones'',''public_phone_labels'',''public_emails'',''source_urls'',''collected_at'',''cnpj'',''founding_date''');
 d:=replace(d,'IF k=''collected_at'' THEN IF jsonb_typeof(item)<>''string'' THEN RAISE EXCEPTION ''Invalid collection date'';END IF;',
 'IF k IN(''collected_at'',''cnpj'',''founding_date'') THEN IF jsonb_typeof(item)<>''string'' OR length(item#>>''{}'')>100 THEN RAISE EXCEPTION ''Invalid public fact'';END IF;
 IF k=''cnpj'' AND (item#>>''{}'') !~ ''^[0-9]{2}\.[0-9]{3}\.[0-9]{3}/[0-9]{4}-[0-9]{2}$'' THEN RAISE EXCEPTION ''Invalid public CNPJ'';END IF;
 IF k=''founding_date'' AND (item#>>''{}'') !~ ''^[0-9]{4}(-[0-9]{2}-[0-9]{2})?$'' THEN RAISE EXCEPTION ''Invalid founding date'';END IF;');
 EXECUTE d;
END$$;
CREATE FUNCTION public.refresh_agency_managed_flag() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$DECLARE aid uuid;BEGIN
 aid:=CASE WHEN TG_OP='DELETE' THEN OLD.agency_id ELSE NEW.agency_id END;
 UPDATE public.agencies SET profile_managed=EXISTS(SELECT 1 FROM public.agency_members WHERE agency_id=aid AND active AND role IN('owner','manager','broker','staff')) WHERE id=aid;
 IF TG_OP='UPDATE' AND OLD.agency_id<>NEW.agency_id THEN UPDATE public.agencies SET profile_managed=EXISTS(SELECT 1 FROM public.agency_members WHERE agency_id=OLD.agency_id AND active AND role IN('owner','manager','broker','staff')) WHERE id=OLD.agency_id;END IF;
 RETURN NULL;END$$;
REVOKE ALL ON FUNCTION public.refresh_agency_managed_flag() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER business_managed_membership AFTER INSERT OR UPDATE OR DELETE ON public.agency_members FOR EACH ROW EXECUTE FUNCTION public.refresh_agency_managed_flag();
UPDATE public.agencies a SET profile_managed=EXISTS(SELECT 1 FROM public.agency_members m WHERE m.agency_id=a.id AND m.active AND m.role IN('owner','manager','broker','staff'));
DO $$DECLARE d text;BEGIN
 SELECT pg_get_functiondef('public.update_agency_profile(uuid,jsonb,text[])'::regprocedure) INTO d;
 d:=replace(d,'profile_managed=true','profile_managed=EXISTS(SELECT 1 FROM public.agency_members WHERE agency_id=p_agency_id AND active AND role IN(''owner'',''manager'',''broker'',''staff''))');EXECUTE d;
END$$;
ALTER TABLE public.agency_access_requests ADD COLUMN granted_role text CHECK(granted_role IN('owner','manager','broker','staff'));
DO $$DECLARE d text;BEGIN
 SELECT pg_get_functiondef('public.decide_agency_access_request(uuid,boolean,text,text)'::regprocedure) INTO d;
 d:=replace(d,'decision_note=left(p_note,2000)','granted_role=CASE WHEN p_approve THEN p_role ELSE NULL END,decision_note=left(p_note,2000)');EXECUTE d;
END$$;
CREATE OR REPLACE FUNCTION public.request_agency_access(p_agency_id uuid,p_data jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$DECLARE r public.agency_access_requests;k text;BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.agencies WHERE id=p_agency_id AND status='active') OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>16384 THEN RAISE EXCEPTION 'Invalid access request';END IF;
 FOR k IN SELECT jsonb_object_keys(p_data) LOOP IF k NOT IN('agency_id','name','requested_role','email','phone','creci','justification') OR jsonb_typeof(p_data->k)<>'string' THEN RAISE EXCEPTION 'Unsupported access request field';END IF;END LOOP;
 IF length(trim(coalesce(p_data->>'name','')))<2 OR length(p_data->>'name')>100 OR coalesce(p_data->>'requested_role','') NOT IN('owner','manager','broker','staff') OR coalesce(p_data->>'email','') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' OR length(p_data->>'email')>254 OR coalesce(p_data->>'phone','') !~ '^[+0-9() .-]{8,30}$' OR length(coalesce(p_data->>'creci',''))>40 OR length(trim(coalesce(p_data->>'justification','')))<10 OR length(p_data->>'justification')>3000 OR (p_data?'agency_id' AND p_data->>'agency_id'<>p_agency_id::text) THEN RAISE EXCEPTION 'Invalid access request contact data';END IF;
 IF public.has_agency_role(p_agency_id) THEN RAISE EXCEPTION 'Already a member';END IF;
 INSERT INTO public.agency_access_requests(agency_id,user_id,data) VALUES(p_agency_id,auth.uid(),p_data-'agency_id') RETURNING * INTO r;RETURN to_jsonb(r);END$$;
ALTER TABLE public.agency_property_corrections ADD COLUMN decided_at timestamptz,ADD COLUMN decided_by uuid REFERENCES auth.users,ADD COLUMN decision_note text;
CREATE FUNCTION public.decide_agency_property_correction(p_request_id uuid,p_approve boolean,p_note text DEFAULT '') RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.agency_property_corrections;p public.properties;fields jsonb;traits jsonb;k text;BEGIN
 IF NOT public.is_admin() OR auth.uid() IS NULL THEN RAISE EXCEPTION 'Admin only';END IF;
 SELECT * INTO r FROM public.agency_property_corrections WHERE id=p_request_id FOR UPDATE;
 IF r.id IS NULL OR r.status<>'pending' OR p_approve IS NULL THEN RAISE EXCEPTION 'Pending correction not found';END IF;
 IF p_approve THEN
  SELECT * INTO p FROM public.properties WHERE id=r.property_id FOR UPDATE;
  IF p.id IS NULL OR p.status='import_merged' THEN RAISE EXCEPTION 'Property not available';END IF;
  FOR k IN SELECT jsonb_object_keys(r.patch) LOOP IF k NOT IN('title','type','district','area','front','depth','beds','description','address','lat','lng','points','photo_url','photos','characteristics') THEN RAISE EXCEPTION 'Unsupported correction field';END IF;END LOOP;
  IF r.patch?'lat' OR r.patch?'lng' THEN
   IF NOT public.sync_point_in_municipality(coalesce((r.patch->>'lat')::float8,p.lat),coalesce((r.patch->>'lng')::float8,p.lng)) THEN RAISE EXCEPTION 'Outside IBGE municipal boundary';END IF;
  END IF;
  fields:=r.patch-'characteristics';traits:=coalesce(r.patch->'characteristics','{}');p:=jsonb_populate_record(p,fields);
  IF r.patch?'address' AND NOT(r.patch?'lat' OR r.patch?'lng') AND NOT p.location_locked THEN p.lat:=NULL;p.lng:=NULL;p.location_precision:='unknown';p.location_provider:=NULL;END IF;
  INSERT INTO public.agency_property_edit_audit(agency_id,property_id,actor_id,patch) VALUES(r.agency_id,r.property_id,auth.uid(),r.patch);
  UPDATE public.properties SET title=p.title,type=p.type,district=p.district,area=p.area,front=p.front,depth=p.depth,beds=p.beds,description=p.description,address=p.address,lat=p.lat,lng=p.lng,points=p.points,photo_url=p.photo_url,photos=p.photos,location_provider=p.location_provider,location_precision=CASE WHEN r.patch?'lat' OR r.patch?'lng' THEN 'manual' ELSE p.location_precision END,location_locked=CASE WHEN r.patch?'lat' OR r.patch?'lng' THEN true ELSE p.location_locked END,
   metadata=metadata||jsonb_build_object('characteristics',coalesce(metadata->'characteristics','{}')||traits,'adminCharacteristics',coalesce(metadata->'adminCharacteristics','{}')||traits,'admin_review',jsonb_build_object('fields',coalesce(metadata->'admin_review'->'fields','{}')||fields,'reviewed_at',now())) WHERE id=p.id;
  IF r.patch?'address' AND NOT(r.patch?'lat' OR r.patch?'lng') AND NOT p.location_locked THEN INSERT INTO public.geocoding_queue(property_id,address_hash) VALUES(p.id,md5(coalesce(p.address,'')||coalesce(p.district,''))) ON CONFLICT(property_id) DO UPDATE SET status='pending',attempts=0,next_attempt_at=now(),updated_at=now();END IF;
 END IF;
 UPDATE public.agency_property_corrections SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,decided_at=now(),decided_by=auth.uid(),decision_note=left(p_note,2000) WHERE id=r.id RETURNING * INTO r;
 RETURN to_jsonb(r);
END$$;
REVOKE ALL ON FUNCTION public.decide_agency_property_correction(uuid,boolean,text) FROM PUBLIC,anon;GRANT EXECUTE ON FUNCTION public.decide_agency_property_correction(uuid,boolean,text) TO authenticated;
CREATE OR REPLACE FUNCTION public.business_admin_dashboard() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$BEGIN IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin only';END IF;RETURN jsonb_build_object('requests',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY created_at DESC),'[]') FROM public.agency_access_requests r),'members',(SELECT coalesce(jsonb_agg(to_jsonb(m)),'[]') FROM public.agency_members m),'agencies',(SELECT coalesce(jsonb_agg(to_jsonb(a)),'[]') FROM public.agencies a),'corrections',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY created_at DESC),'[]') FROM public.agency_property_corrections c));END$$;
COMMIT;
