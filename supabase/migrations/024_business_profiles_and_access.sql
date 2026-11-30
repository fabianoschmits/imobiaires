BEGIN;
ALTER TABLE public.agencies
 ADD COLUMN website_url text, ADD COLUMN whatsapp text, ADD COLUMN description text,
 ADD COLUMN cover_photo_url text, ADD COLUMN address text, ADD COLUMN latitude double precision,
 ADD COLUMN longitude double precision, ADD COLUMN business_hours jsonb NOT NULL DEFAULT '{}',
 ADD COLUMN social_links jsonb NOT NULL DEFAULT '{}', ADD COLUMN commercial_metadata jsonb NOT NULL DEFAULT '{}',
 ADD COLUMN profile_last_synced_at timestamptz, ADD COLUMN profile_managed boolean NOT NULL DEFAULT false;
ALTER TABLE public.agencies ADD CONSTRAINT agency_profile_coordinates CHECK ((latitude IS NULL OR latitude BETWEEN -90 AND 90) AND (longitude IS NULL OR longitude BETWEEN -180 AND 180));
CREATE TABLE public.agency_profile_state(agency_id uuid PRIMARY KEY REFERENCES public.agencies ON DELETE CASCADE, imported_profile jsonb NOT NULL DEFAULT '{}', locked_fields text[] NOT NULL DEFAULT '{}', source_id text REFERENCES public.import_sources, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.agency_access_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),agency_id uuid NOT NULL REFERENCES public.agencies,user_id uuid NOT NULL REFERENCES auth.users,status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','approved','rejected','cancelled')),data jsonb NOT NULL DEFAULT '{}',created_at timestamptz NOT NULL DEFAULT now(),decided_at timestamptz,decided_by uuid REFERENCES auth.users,decision_note text);
CREATE UNIQUE INDEX agency_access_pending ON public.agency_access_requests(agency_id,user_id) WHERE status='pending';
CREATE TABLE public.agency_member_audit(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,agency_id uuid NOT NULL REFERENCES public.agencies,user_id uuid NOT NULL REFERENCES auth.users,actor_id uuid NOT NULL REFERENCES auth.users,action text NOT NULL,role text,created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.agency_members ADD COLUMN active boolean NOT NULL DEFAULT true;
DO $$DECLARE c record;BEGIN FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='public.agency_members'::regclass AND contype='c' LOOP EXECUTE format('ALTER TABLE public.agency_members DROP CONSTRAINT %I',c.conname);END LOOP;END$$;
INSERT INTO public.agency_member_audit(agency_id,user_id,actor_id,action,role) SELECT agency_id,user_id,user_id,'legacy_admin_removed',role FROM public.agency_members WHERE role='admin';
UPDATE public.agency_members SET role='staff',active=false WHERE role='admin';
ALTER TABLE public.agency_members ADD CONSTRAINT agency_business_role CHECK(role IN('owner','manager','broker','staff','member'));
CREATE FUNCTION public.has_agency_role(p_agency_id uuid,p_roles text[] DEFAULT ARRAY['owner','manager','broker','staff','member']) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT public.is_admin() OR EXISTS(SELECT 1 FROM public.agency_members m JOIN public.agencies a ON a.id=m.agency_id WHERE m.agency_id=p_agency_id AND m.user_id=auth.uid() AND m.active AND m.role=ANY(p_roles) AND a.status='active') $$;
REVOKE ALL ON FUNCTION public.has_agency_role(uuid,text[]) FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.has_agency_role(uuid,text[]) TO authenticated,service_role;
DO $$DECLARE t text;BEGIN FOREACH t IN ARRAY ARRAY['agency_profile_state','agency_access_requests','agency_member_audit'] LOOP EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('REVOKE ALL ON public.%I FROM anon,authenticated',t);EXECUTE format('GRANT ALL ON public.%I TO service_role',t);END LOOP;END$$;
GRANT SELECT ON public.agency_access_requests,public.agency_member_audit,public.agency_profile_state TO authenticated;
CREATE POLICY requests_private ON public.agency_access_requests FOR SELECT TO authenticated USING(user_id=auth.uid() OR public.is_admin());
CREATE POLICY audit_admin ON public.agency_member_audit FOR SELECT TO authenticated USING(public.is_admin());
CREATE POLICY profile_state_member ON public.agency_profile_state FOR SELECT TO authenticated USING(public.has_agency_role(agency_id));
CREATE FUNCTION public.business_public_url(p_url text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT p_url IS NULL OR p_url='' OR (length(p_url)<=2048 AND p_url ~* '^https?://[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(:[0-9]{1,5})?([/?#][^[:space:]\\]*)?$' AND p_url !~* '^https?://([^/]*@|[^/]*(\.local|\.localhost|\.internal|\.test|\.invalid)([:/?#]|$))');
$$;
REVOKE ALL ON FUNCTION public.business_public_url(text) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.apply_agency_profile(p_agency_id uuid,p_profile jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE k text; item jsonb; allowed text[]:=ARRAY['name','phone','email','owner_name','creci','logo_url','website_url','whatsapp','description','cover_photo_url','address','latitude','longitude','business_hours','social_links','commercial_metadata'];BEGIN
 IF jsonb_typeof(p_profile)<>'object' OR octet_length(p_profile::text)>65536 THEN RAISE EXCEPTION 'Invalid profile';END IF;
 FOR k IN SELECT jsonb_object_keys(p_profile) LOOP IF NOT k=ANY(allowed) THEN RAISE EXCEPTION 'Unsupported profile field: %',k;END IF;END LOOP;
 FOREACH k IN ARRAY ARRAY['website_url','logo_url','cover_photo_url'] LOOP IF p_profile?k AND NOT public.business_public_url(p_profile->>k) THEN RAISE EXCEPTION 'Invalid public URL: %',k;END IF;END LOOP;
 IF p_profile?'social_links' THEN
  IF jsonb_typeof(p_profile->'social_links')<>'object' THEN RAISE EXCEPTION 'Invalid social links';END IF;
  FOR k,item IN SELECT * FROM jsonb_each(p_profile->'social_links') LOOP IF k NOT IN('instagram','facebook','linkedin','youtube','tiktok','twitter','x') OR jsonb_typeof(item)<>'string' OR NOT public.business_public_url(item#>>'{}') THEN RAISE EXCEPTION 'Invalid social link';END IF;END LOOP;
 END IF;
 IF p_profile?'commercial_metadata' THEN
  IF jsonb_typeof(p_profile->'commercial_metadata')<>'object' THEN RAISE EXCEPTION 'Invalid public metadata';END IF;
  FOR k,item IN SELECT * FROM jsonb_each(p_profile->'commercial_metadata') LOOP
   IF k NOT IN('public_phones','public_emails','source_urls','collected_at') THEN RAISE EXCEPTION 'Private or unsupported metadata field';END IF;
   IF k='collected_at' THEN IF jsonb_typeof(item)<>'string' THEN RAISE EXCEPTION 'Invalid collection date';END IF;
   ELSE IF jsonb_typeof(item)<>'array' OR jsonb_array_length(item)>30 THEN RAISE EXCEPTION 'Invalid metadata list';END IF;
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(item) v WHERE jsonb_typeof(v)<>'string' OR length(v#>>'{}')>2048 OR (k='source_urls' AND NOT public.business_public_url(v#>>'{}')) OR (k='public_emails' AND (v#>>'{}') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') OR (k='public_phones' AND (v#>>'{}') !~ '^[+0-9() .-]{8,40}$')) THEN RAISE EXCEPTION 'Invalid metadata value';END IF;
   END IF;
  END LOOP;
 END IF;

 UPDATE public.agencies a SET name=coalesce(p_profile->>'name',a.name),phone=CASE WHEN p_profile?'phone' THEN p_profile->>'phone' ELSE a.phone END,email=CASE WHEN p_profile?'email' THEN p_profile->>'email' ELSE a.email END,owner_name=CASE WHEN p_profile?'owner_name' THEN p_profile->>'owner_name' ELSE a.owner_name END,creci=CASE WHEN p_profile?'creci' THEN p_profile->>'creci' ELSE a.creci END,logo_url=CASE WHEN p_profile?'logo_url' THEN p_profile->>'logo_url' ELSE a.logo_url END,website_url=CASE WHEN p_profile?'website_url' THEN p_profile->>'website_url' ELSE a.website_url END,whatsapp=CASE WHEN p_profile?'whatsapp' THEN p_profile->>'whatsapp' ELSE a.whatsapp END,description=CASE WHEN p_profile?'description' THEN p_profile->>'description' ELSE a.description END,cover_photo_url=CASE WHEN p_profile?'cover_photo_url' THEN p_profile->>'cover_photo_url' ELSE a.cover_photo_url END,address=CASE WHEN p_profile?'address' THEN p_profile->>'address' ELSE a.address END,latitude=CASE WHEN p_profile?'latitude' THEN (p_profile->>'latitude')::double precision ELSE a.latitude END,longitude=CASE WHEN p_profile?'longitude' THEN (p_profile->>'longitude')::double precision ELSE a.longitude END,business_hours=coalesce(p_profile->'business_hours',a.business_hours),social_links=coalesce(p_profile->'social_links',a.social_links),commercial_metadata=a.commercial_metadata||coalesce(p_profile->'commercial_metadata','{}') WHERE id=p_agency_id;
END$$;
REVOKE ALL ON FUNCTION public.apply_agency_profile(uuid,jsonb) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.sync_agency_profile(p_source_id text,p_profile jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE aid uuid;s public.agency_profile_state;v jsonb;BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Backend only';END IF;
 SELECT agency_id INTO aid FROM public.import_sources WHERE id=p_source_id;IF aid IS NULL THEN RAISE EXCEPTION 'Source has no agency';END IF;
 PERFORM 1 FROM public.agencies WHERE id=aid FOR UPDATE;
 INSERT INTO public.agency_profile_state(agency_id,source_id) VALUES(aid,p_source_id) ON CONFLICT(agency_id) DO NOTHING;
 SELECT * INTO s FROM public.agency_profile_state WHERE agency_id=aid FOR UPDATE;
 SELECT coalesce(jsonb_object_agg(key,value),'{}') INTO p_profile FROM jsonb_each(p_profile) WHERE value<>'null'::jsonb AND value<>'""'::jsonb AND value<>'{}'::jsonb AND value<>'[]'::jsonb;
 v:=p_profile-s.locked_fields;PERFORM public.apply_agency_profile(aid,v);
 UPDATE public.agency_profile_state SET imported_profile=imported_profile||p_profile,source_id=p_source_id,updated_at=now() WHERE agency_id=aid;
 UPDATE public.agencies SET profile_last_synced_at=now() WHERE id=aid;RETURN (SELECT to_jsonb(a) FROM public.agencies a WHERE id=aid);
END$$;
REVOKE ALL ON FUNCTION public.sync_agency_profile(text,jsonb) FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION public.sync_agency_profile(text,jsonb) TO service_role;
CREATE FUNCTION public.update_agency_profile(p_agency_id uuid,p_patch jsonb,p_restore_fields text[] DEFAULT '{}') RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.agency_profile_state;k text;v jsonb:='{}';BEGIN
 IF NOT public.has_agency_role(p_agency_id,ARRAY['owner','manager']) THEN RAISE EXCEPTION 'Not authorized';END IF;
 PERFORM 1 FROM public.agencies WHERE id=p_agency_id FOR UPDATE;
 INSERT INTO public.agency_profile_state(agency_id) VALUES(p_agency_id) ON CONFLICT DO NOTHING;SELECT * INTO s FROM public.agency_profile_state WHERE agency_id=p_agency_id FOR UPDATE;
 FOREACH k IN ARRAY p_restore_fields LOOP IF s.imported_profile?k THEN v:=v||jsonb_build_object(k,s.imported_profile->k);END IF;END LOOP;
 PERFORM public.apply_agency_profile(p_agency_id,v||p_patch);
 UPDATE public.agency_profile_state SET locked_fields=ARRAY(SELECT DISTINCT x FROM unnest(s.locked_fields||ARRAY(SELECT jsonb_object_keys(p_patch))) x WHERE NOT x=ANY(p_restore_fields)),updated_at=now() WHERE agency_id=p_agency_id;
 UPDATE public.agencies SET profile_managed=true WHERE id=p_agency_id;RETURN (SELECT to_jsonb(a) FROM public.agencies a WHERE id=p_agency_id);
END$$;
CREATE FUNCTION public.request_agency_access(p_agency_id uuid,p_data jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$DECLARE r public.agency_access_requests;BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.agencies WHERE id=p_agency_id AND status='active') OR jsonb_typeof(p_data)<>'object' OR octet_length(p_data::text)>16384 THEN RAISE EXCEPTION 'Invalid access request';END IF;
 IF public.has_agency_role(p_agency_id) THEN RAISE EXCEPTION 'Already a member';END IF;
 INSERT INTO public.agency_access_requests(agency_id,user_id,data) VALUES(p_agency_id,auth.uid(),p_data) RETURNING * INTO r;RETURN to_jsonb(r);END$$;
CREATE FUNCTION public.cancel_agency_access_request(p_request_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$BEGIN UPDATE public.agency_access_requests SET status='cancelled',decided_at=now() WHERE id=p_request_id AND user_id=auth.uid() AND status='pending';IF NOT FOUND THEN RAISE EXCEPTION 'Pending request not found';END IF;END$$;
CREATE FUNCTION public.manage_agency_member(p_agency_id uuid,p_user_id uuid,p_role text,p_revoke boolean DEFAULT false) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$BEGIN
 IF NOT public.is_admin() OR auth.uid() IS NULL THEN RAISE EXCEPTION 'Admin only';END IF;
 IF p_role IS NULL OR p_role NOT IN('owner','manager','broker','staff') THEN RAISE EXCEPTION 'Invalid business role';END IF;
 INSERT INTO public.agency_members(agency_id,user_id,role,active) VALUES(p_agency_id,p_user_id,p_role,NOT p_revoke) ON CONFLICT(agency_id,user_id) DO UPDATE SET role=excluded.role,active=excluded.active;
 INSERT INTO public.agency_member_audit(agency_id,user_id,actor_id,action,role) VALUES(p_agency_id,p_user_id,auth.uid(),CASE WHEN p_revoke THEN 'revoke' ELSE 'grant' END,p_role);END$$;
CREATE FUNCTION public.decide_agency_access_request(p_request_id uuid,p_approve boolean,p_role text DEFAULT 'owner',p_note text DEFAULT '') RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$DECLARE r public.agency_access_requests;BEGIN
 IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin only';END IF;SELECT * INTO r FROM public.agency_access_requests WHERE id=p_request_id FOR UPDATE;
 IF r.id IS NULL OR r.status<>'pending' OR r.user_id=auth.uid() THEN RAISE EXCEPTION 'Invalid decision';END IF;
 IF p_approve THEN PERFORM public.manage_agency_member(r.agency_id,r.user_id,p_role,false);END IF;
 UPDATE public.agency_access_requests SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,decided_at=now(),decided_by=auth.uid(),decision_note=left(p_note,2000) WHERE id=r.id RETURNING * INTO r;RETURN to_jsonb(r);END$$;
CREATE FUNCTION public.business_admin_dashboard() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$BEGIN IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin only';END IF;RETURN jsonb_build_object('requests',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY created_at DESC),'[]') FROM public.agency_access_requests r),'members',(SELECT coalesce(jsonb_agg(to_jsonb(m)),'[]') FROM public.agency_members m),'agencies',(SELECT coalesce(jsonb_agg(to_jsonb(a)),'[]') FROM public.agencies a));END$$;
DO $$DECLARE f record;BEGIN FOR f IN SELECT oid::regprocedure sig FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN('update_agency_profile','request_agency_access','cancel_agency_access_request','manage_agency_member','decide_agency_access_request','business_admin_dashboard') LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon',f.sig);EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',f.sig);END LOOP;END$$;
ALTER TABLE public.import_requests DROP CONSTRAINT import_requests_kind_check;
ALTER TABLE public.import_requests ADD CONSTRAINT import_requests_kind_check CHECK(kind IN('sync','geocode','agency_profiles'));
COMMIT;

