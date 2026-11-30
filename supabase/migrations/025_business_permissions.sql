BEGIN;
-- Commercial mutations go through bounded RPCs; old permissive policies cannot bypass this boundary.
REVOKE INSERT,UPDATE,DELETE ON public.agencies,public.agency_members,public.properties,public.offers FROM anon,authenticated;
GRANT EXECUTE ON FUNCTION public.has_agency_role(uuid,text[]) TO anon;
DROP POLICY offers_select_public_or_member_or_admin ON public.offers;
CREATE POLICY offers_select_public_or_member_or_admin ON public.offers FOR SELECT USING (
 public.has_agency_role(agency_id) OR (status='published' AND EXISTS(SELECT 1 FROM public.properties p WHERE p.id=property_id AND p.status='published') AND EXISTS(SELECT 1 FROM public.agencies a WHERE a.id=agency_id AND a.status='active'))
);
CREATE OR REPLACE FUNCTION public.create_agency_with_owner(p_name text,p_slug text,p_owner_name text DEFAULT '',p_creci text DEFAULT '',p_phone text DEFAULT '') RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$DECLARE a public.agencies;BEGIN IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin only';END IF;INSERT INTO public.agencies(name,slug,owner_name,creci,phone) VALUES(p_name,p_slug,p_owner_name,p_creci,p_phone) RETURNING * INTO a;INSERT INTO public.agency_members(agency_id,user_id,role) VALUES(a.id,auth.uid(),'owner');RETURN to_jsonb(a);END$$;
-- Existing manual creation/offer RPCs must use current active business roles.
DO $$DECLARE f record;d text;BEGIN FOR f IN SELECT oid FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN('create_property_with_offer','upsert_manual_offer') LOOP SELECT pg_get_functiondef(f.oid) INTO d;d:=regexp_replace(d,'public.is_admin\(\)\s+OR EXISTS\s*\(\s*SELECT 1 FROM public.agency_members m\s+WHERE m.agency_id = p_agency_id AND m.user_id = v_uid\s*\)','public.has_agency_role(p_agency_id, ARRAY[''owner'',''manager'',''broker''])','i');d:=replace(d,'public.is_admin() OR EXISTS(SELECT 1 FROM public.agency_members WHERE user_id=auth.uid() AND agency_id=p_agency_id)','public.has_agency_role(p_agency_id,ARRAY[''owner'',''manager'',''broker''])');EXECUTE d;END LOOP;END$$;
ALTER TABLE public.offers ADD COLUMN source_reference text;

CREATE TABLE public.agency_offer_overrides(offer_id uuid PRIMARY KEY REFERENCES public.offers ON DELETE CASCADE,agency_id uuid NOT NULL REFERENCES public.agencies,hidden boolean NOT NULL DEFAULT false,updated_by uuid REFERENCES auth.users,updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.agency_property_corrections(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),agency_id uuid NOT NULL REFERENCES public.agencies,property_id text NOT NULL REFERENCES public.properties,requested_by uuid NOT NULL REFERENCES auth.users,patch jsonb NOT NULL,status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','approved','rejected')),created_at timestamptz NOT NULL DEFAULT now());
DO $$DECLARE t text;BEGIN FOREACH t IN ARRAY ARRAY['agency_offer_overrides','agency_property_corrections'] LOOP EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('REVOKE ALL ON public.%I FROM anon,authenticated',t);EXECUTE format('GRANT ALL ON public.%I TO service_role',t);EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);EXECUTE format('CREATE POLICY member_read ON public.%I FOR SELECT TO authenticated USING(public.has_agency_role(agency_id))',t);END LOOP;END$$;
CREATE TABLE public.agency_property_edit_audit(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,agency_id uuid NOT NULL REFERENCES public.agencies,property_id text NOT NULL REFERENCES public.properties,actor_id uuid NOT NULL REFERENCES auth.users,patch jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.agency_property_edit_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_property_edit_audit FROM anon,authenticated;GRANT ALL ON public.agency_property_edit_audit TO service_role;
GRANT SELECT ON public.agency_property_edit_audit TO authenticated;
CREATE POLICY private_property_audit ON public.agency_property_edit_audit FOR SELECT TO authenticated USING(public.is_admin());
CREATE FUNCTION public.preserve_business_overrides() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$BEGIN IF TG_TABLE_NAME='offers' THEN IF EXISTS(SELECT 1 FROM public.agency_offer_overrides WHERE offer_id=NEW.id AND hidden) THEN NEW.status:='inactive';END IF;ELSE IF NOT public.is_admin() AND OLD.metadata?'commercial_review' AND current_setting('imobiaires.commercial_edit',true) IS DISTINCT FROM 'on' THEN NEW:=jsonb_populate_record(NEW,(OLD.metadata->'commercial_review'->'fields')-ARRAY(SELECT jsonb_object_keys(coalesce(OLD.metadata->'admin_review'->'fields','{}'))));NEW.metadata:=NEW.metadata||jsonb_build_object('commercial_review',OLD.metadata->'commercial_review');IF OLD.metadata->'commercial_review'?'characteristics' THEN NEW.metadata:=jsonb_set(NEW.metadata,'{characteristics}',coalesce(NEW.metadata->'characteristics','{}')||(OLD.metadata->'commercial_review'->'characteristics'));END IF;END IF;END IF;RETURN NEW;END$$;
CREATE TRIGGER zz_business_offer_overrides BEFORE INSERT OR UPDATE ON public.offers FOR EACH ROW EXECUTE FUNCTION public.preserve_business_overrides();
CREATE TRIGGER zz_business_property_overrides BEFORE UPDATE ON public.properties FOR EACH ROW EXECUTE FUNCTION public.preserve_business_overrides();
-- The RPC owner is trusted; clients have no direct write grants.
CREATE OR REPLACE FUNCTION public.guard_sync_provenance() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$BEGIN IF current_user='postgres' OR auth.role()='service_role' OR public.is_admin() THEN RETURN NEW;END IF;IF NEW.origin<>'manual' THEN RAISE EXCEPTION 'Importer provenance is backend-only';END IF;IF TG_TABLE_NAME='offers' THEN IF NEW.external_listing_id IS NOT NULL OR NEW.source_url IS NOT NULL THEN RAISE EXCEPTION 'External fields backend-only';END IF;ELSE IF NEW.location_provider IS NOT NULL OR NEW.location_locked OR NEW.metadata<>'{}'::jsonb THEN RAISE EXCEPTION 'Importer metadata backend-only';END IF;END IF;RETURN NEW;END$$;
UPDATE public.offers o SET source_reference=coalesce(nullif(e.normalized_data->>'sourceReference',''),nullif(e.normalized_data->>'reference',''),nullif(e.normalized_data->>'ref_code',''),(SELECT nullif(trim(value),'') FROM jsonb_each_text(coalesce(e.normalized_data->'sourceFacts','{}')) WHERE lower(trim(key, ' :')) IN('código','codigo','referência','referencia','ref','cód','cod') LIMIT 1)) FROM public.external_listings e WHERE e.id=o.external_listing_id;
UPDATE public.offers SET source_reference=NULL WHERE source_reference ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
CREATE FUNCTION public.get_agency_workspace(p_agency_id uuid,p_offset integer DEFAULT 0,p_limit integer DEFAULT 50) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$DECLARE result jsonb;BEGIN IF NOT public.has_agency_role(p_agency_id) THEN RAISE EXCEPTION 'Not authorized';END IF;SELECT jsonb_build_object('properties',coalesce(jsonb_agg(x.row),'[]'),'total',(SELECT count(DISTINCT property_id) FROM public.offers WHERE agency_id=p_agency_id),'offset',greatest(p_offset,0),'limit',least(greatest(p_limit,1),100)) INTO result FROM (SELECT to_jsonb(p)||jsonb_build_object('offers',(SELECT jsonb_agg(to_jsonb(o)||jsonb_build_object('hidden',coalesce(v.hidden,false))) FROM public.offers o LEFT JOIN public.agency_offer_overrides v ON v.offer_id=o.id WHERE o.property_id=p.id AND o.agency_id=p_agency_id)) row FROM public.properties p WHERE EXISTS(SELECT 1 FROM public.offers o WHERE o.property_id=p.id AND o.agency_id=p_agency_id) ORDER BY p.created_at DESC,p.id OFFSET greatest(p_offset,0) LIMIT least(greatest(p_limit,1),100))x;RETURN result;END$$;
CREATE FUNCTION public.business_offer_publication_allowed(p_offer_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE o public.offers;oldrole text;v jsonb;BEGIN
 SELECT * INTO o FROM public.offers WHERE id=p_offer_id;
 IF o.origin='manual' THEN RETURN EXISTS(SELECT 1 FROM public.properties WHERE id=o.property_id AND status='published');END IF;
 IF NOT EXISTS(SELECT 1 FROM public.external_listings WHERE id=o.external_listing_id AND status='active') THEN RETURN false;END IF;
 oldrole:=current_setting('request.jwt.claim.role',true);PERFORM set_config('request.jwt.claim.role','service_role',true);
 v:=public.import_publication_check(o.property_id);
 PERFORM set_config('request.jwt.claim.role',coalesce(oldrole,''),true);
 RETURN coalesce((v->>'eligible')::boolean,false) AND public.import_offer_blockers(o.id)='[]';
END$$;
REVOKE ALL ON FUNCTION public.business_offer_publication_allowed(uuid) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.set_agency_offer_visibility(p_agency_id uuid,p_offer_id uuid,p_hidden boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$DECLARE o public.offers;BEGIN
 IF NOT public.has_agency_role(p_agency_id,ARRAY['owner','manager','broker']) OR p_hidden IS NULL THEN RAISE EXCEPTION 'Not authorized';END IF;
 SELECT * INTO o FROM public.offers WHERE id=p_offer_id AND agency_id=p_agency_id FOR UPDATE;IF o.id IS NULL THEN RAISE EXCEPTION 'Offer not found';END IF;
 INSERT INTO public.agency_offer_overrides(offer_id,agency_id,hidden,updated_by) VALUES(p_offer_id,p_agency_id,p_hidden,auth.uid()) ON CONFLICT(offer_id) DO UPDATE SET hidden=excluded.hidden,updated_by=excluded.updated_by,updated_at=now();
 IF p_hidden THEN UPDATE public.offers SET status='inactive' WHERE id=o.id;
 ELSE
  IF o.origin='imported' THEN UPDATE public.offers SET status='import_staged' WHERE id=o.id;END IF;
  UPDATE public.offers SET status=CASE WHEN public.business_offer_publication_allowed(o.id) THEN 'published' ELSE 'inactive' END WHERE id=o.id;
 END IF;
END$$;
CREATE FUNCTION public.delete_agency_listing(p_agency_id uuid,p_property_id text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$DECLARE o record;BEGIN IF NOT public.has_agency_role(p_agency_id,ARRAY['owner','manager','broker']) THEN RAISE EXCEPTION 'Not authorized';END IF;FOR o IN SELECT id FROM public.offers WHERE agency_id=p_agency_id AND property_id=p_property_id LOOP PERFORM public.set_agency_offer_visibility(p_agency_id,o.id,true);END LOOP;END$$;
CREATE FUNCTION public.edit_commercial_property(p_agency_id uuid,p_property_id text,p_patch jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$DECLARE p public.properties;k text;allowed text[]:=ARRAY['title','type','district','area','front','depth','beds','description','address','lat','lng','points','photo_url','photos','characteristics'];c uuid;traits jsonb;fields jsonb;BEGIN
 IF NOT public.has_agency_role(p_agency_id,ARRAY['owner','manager','broker']) THEN RAISE EXCEPTION 'Not authorized';END IF;
 IF jsonb_typeof(p_patch)<>'object' OR octet_length(p_patch::text)>131072 THEN RAISE EXCEPTION 'Invalid patch';END IF;
 FOR k IN SELECT jsonb_object_keys(p_patch) LOOP IF NOT k=ANY(allowed) THEN RAISE EXCEPTION 'Unsupported property field %',k;END IF;END LOOP;
 IF (p_patch?'lat' OR p_patch?'lng') AND NOT public.is_admin() THEN RAISE EXCEPTION 'Manual coordinates require administrator';END IF;
 IF p_patch?'characteristics' AND (jsonb_typeof(p_patch->'characteristics')<>'object' OR octet_length((p_patch->'characteristics')::text)>32768) THEN RAISE EXCEPTION 'Invalid characteristics';END IF;
 SELECT * INTO p FROM public.properties WHERE id=p_property_id FOR UPDATE;IF p.id IS NULL OR NOT EXISTS(SELECT 1 FROM public.offers WHERE agency_id=p_agency_id AND property_id=p.id) THEN RAISE EXCEPTION 'Property not available';END IF;
 IF EXISTS(SELECT 1 FROM public.offers WHERE property_id=p.id AND agency_id<>p_agency_id) THEN INSERT INTO public.agency_property_corrections(agency_id,property_id,requested_by,patch) VALUES(p_agency_id,p.id,auth.uid(),p_patch) RETURNING id INTO c;RETURN jsonb_build_object('status','pending','correction_id',c);END IF;
 INSERT INTO public.agency_property_edit_audit(agency_id,property_id,actor_id,patch) VALUES(p_agency_id,p.id,auth.uid(),p_patch);
 traits:=coalesce(p_patch->'characteristics','{}');fields:=p_patch-'characteristics';
 IF p_patch?'lat' OR p_patch?'lng' THEN IF NOT public.sync_point_in_municipality(coalesce((p_patch->>'lat')::float8,p.lat),coalesce((p_patch->>'lng')::float8,p.lng)) THEN RAISE EXCEPTION 'Outside IBGE municipal boundary';END IF;END IF;
 PERFORM set_config('imobiaires.commercial_edit','on',true);p:=jsonb_populate_record(p,fields);
 IF p_patch?'address' AND NOT(p_patch?'lat' OR p_patch?'lng') AND NOT p.location_locked THEN p.lat:=NULL;p.lng:=NULL;p.location_precision:='unknown';p.location_provider:=NULL;END IF;
 UPDATE public.properties SET title=p.title,type=p.type,district=p.district,area=p.area,front=p.front,depth=p.depth,beds=p.beds,description=p.description,address=p.address,lat=p.lat,lng=p.lng,points=p.points,photo_url=p.photo_url,photos=p.photos,location_provider=p.location_provider,location_locked=CASE WHEN p_patch?'lat' OR p_patch?'lng' THEN true ELSE location_locked END,location_precision=CASE WHEN p_patch?'lat' OR p_patch?'lng' THEN 'manual' ELSE p.location_precision END,metadata=metadata||jsonb_build_object('characteristics',coalesce(metadata->'characteristics','{}')||traits,'commercial_review',jsonb_build_object('fields',coalesce(metadata->'commercial_review'->'fields','{}')||fields,'characteristics',coalesce(metadata->'commercial_review'->'characteristics','{}')||traits,'agency_id',p_agency_id,'at',now())) WHERE id=p.id RETURNING * INTO p;
 IF p_patch?'address' AND NOT(p_patch?'lat' OR p_patch?'lng') AND NOT p.location_locked THEN INSERT INTO public.geocoding_queue(property_id,address_hash) VALUES(p.id,md5(coalesce(p.address,'')||coalesce(p.district,''))) ON CONFLICT(property_id) DO UPDATE SET status='pending',attempts=0,next_attempt_at=now(),updated_at=now();END IF;
 PERFORM set_config('imobiaires.commercial_edit','off',true);RETURN jsonb_build_object('status','updated','property',to_jsonb(p));END$$;
DO $$DECLARE f record;BEGIN FOR f IN SELECT oid::regprocedure sig FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN('get_agency_workspace','set_agency_offer_visibility','delete_agency_listing','edit_commercial_property') LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon',f.sig);EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',f.sig);END LOOP;END$$;
REVOKE ALL ON FUNCTION public.preserve_business_overrides() FROM PUBLIC,anon,authenticated;
CREATE TABLE public.business_event_daily(day date NOT NULL,metric text NOT NULL,agency_id uuid NOT NULL REFERENCES public.agencies,offer_key text NOT NULL DEFAULT '',property_key text NOT NULL DEFAULT '',count bigint NOT NULL DEFAULT 0,PRIMARY KEY(day,metric,agency_id,offer_key,property_key));
CREATE TABLE public.business_event_dedup(fingerprint text PRIMARY KEY,expires_at timestamptz NOT NULL);
ALTER TABLE public.business_event_daily ENABLE ROW LEVEL SECURITY;ALTER TABLE public.business_event_dedup ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_event_daily,public.business_event_dedup FROM anon,authenticated;GRANT ALL ON public.business_event_daily,public.business_event_dedup TO service_role;
CREATE FUNCTION public.record_business_event(p_metric text,p_agency_id uuid DEFAULT NULL,p_offer_id uuid DEFAULT NULL,p_property_id text DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$DECLARE aid uuid:=p_agency_id;pid text:=p_property_id;fp text;headers jsonb;BEGIN
 IF p_metric NOT IN('agency_view','profile_view','property_view','whatsapp_click','phone_click','website_click','offer_view','contact_click','email_click','social_click','property_click','source_click','contact_open','message_copy') THEN RAISE EXCEPTION 'Invalid metric';END IF;
 IF p_offer_id IS NOT NULL THEN SELECT agency_id,property_id INTO aid,pid FROM public.offers WHERE id=p_offer_id AND status='published';IF aid IS NULL OR (p_agency_id IS NOT NULL AND aid<>p_agency_id) OR (p_property_id IS NOT NULL AND pid<>p_property_id) THEN RETURN false;END IF;END IF;
 IF aid IS NULL OR NOT EXISTS(SELECT 1 FROM public.agencies WHERE id=aid AND status='active' AND NOT is_demo) THEN RETURN false;END IF;
 IF pid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.properties p JOIN public.offers o ON o.property_id=p.id WHERE p.id=pid AND p.status='published' AND o.agency_id=aid AND o.status='published') THEN RETURN false;END IF;
 headers:=coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}');
 -- Only a hash survives; no IP, user agent, session identifier or user ID is stored.
 fp:=md5(coalesce(headers->>'x-forwarded-for',headers->>'x-real-ip','unknown')||date_trunc('hour',now())::text||p_metric||aid::text||coalesce(p_offer_id::text,'')||coalesce(pid,''));
 DELETE FROM public.business_event_dedup WHERE expires_at<now();
 INSERT INTO public.business_event_dedup VALUES(fp,now()+interval '2 hours') ON CONFLICT DO NOTHING;IF NOT FOUND THEN RETURN false;END IF;
 INSERT INTO public.business_event_daily(day,metric,agency_id,offer_key,property_key,count) VALUES(current_date,p_metric,aid,coalesce(p_offer_id::text,''),coalesce(pid,''),1) ON CONFLICT(day,metric,agency_id,offer_key,property_key) DO UPDATE SET count=business_event_daily.count+1;RETURN true;END$$;
CREATE FUNCTION public.get_agency_business_stats(p_agency_id uuid,p_days integer DEFAULT 30) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$BEGIN IF NOT public.has_agency_role(p_agency_id) THEN RAISE EXCEPTION 'Not authorized';END IF;RETURN jsonb_build_object('days',least(greatest(p_days,1),365),'daily',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY date),'[]') FROM (SELECT day AS date,metric,sum(count) count FROM public.business_event_daily WHERE agency_id=p_agency_id AND day>=current_date-least(greatest(p_days,1),365)+1 GROUP BY day,metric)x),'totals',(SELECT coalesce(jsonb_object_agg(metric,n),'{}') FROM (SELECT metric,sum(count) n FROM public.business_event_daily WHERE agency_id=p_agency_id AND day>=current_date-least(greatest(p_days,1),365)+1 GROUP BY metric)x));END$$;
REVOKE ALL ON FUNCTION public.record_business_event(text,uuid,uuid,text),public.get_agency_business_stats(uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_business_event(text,uuid,uuid,text) TO anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_agency_business_stats(uuid,integer) TO authenticated;

COMMIT;




