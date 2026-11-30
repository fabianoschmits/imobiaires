BEGIN;
CREATE OR REPLACE FUNCTION public.preserve_business_overrides() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE fields jsonb;address_conflict boolean;
BEGIN
 IF TG_TABLE_NAME='offers' THEN
  IF EXISTS(SELECT 1 FROM public.agency_offer_overrides WHERE offer_id=NEW.id AND hidden) THEN NEW.status:='inactive';END IF;
 ELSIF NOT public.is_admin() AND OLD.metadata?'commercial_review' AND current_setting('imobiaires.commercial_edit',true) IS DISTINCT FROM 'on' THEN
  fields:=coalesce(OLD.metadata->'commercial_review'->'fields','{}')-ARRAY(SELECT jsonb_object_keys(coalesce(OLD.metadata->'admin_review'->'fields','{}')));
  address_conflict:=(fields?'address' AND NEW.address IS DISTINCT FROM OLD.address) OR (fields?'district' AND NEW.district IS DISTINCT FROM OLD.district);
  NEW:=jsonb_populate_record(NEW,fields);
  IF address_conflict THEN
   NEW.lat:=OLD.lat;NEW.lng:=OLD.lng;NEW.location_precision:=OLD.location_precision;NEW.location_provider:=OLD.location_provider;NEW.location_locked:=OLD.location_locked;
  END IF;
  NEW.metadata:=NEW.metadata||jsonb_build_object('commercial_review',OLD.metadata->'commercial_review');
  IF OLD.metadata->'commercial_review'?'characteristics' THEN NEW.metadata:=jsonb_set(NEW.metadata,'{characteristics}',coalesce(NEW.metadata->'characteristics','{}')||((OLD.metadata->'commercial_review'->'characteristics')-ARRAY(SELECT jsonb_object_keys(coalesce(OLD.metadata->'adminCharacteristics','{}')))));END IF;
 END IF;
 RETURN NEW;
END $$;
-- A district correction also changes an approximate address query. Exact manual points stay locked.
DO $$DECLARE d text;BEGIN
 SELECT pg_get_functiondef('public.edit_commercial_property(uuid,text,jsonb)'::regprocedure) INTO d;
 d:=replace(d,'IF p_patch?''address'' AND NOT(p_patch?''lat'' OR p_patch?''lng'')','IF (p_patch?''address'' OR p_patch?''district'') AND NOT(p_patch?''lat'' OR p_patch?''lng'')');EXECUTE d;
 SELECT pg_get_functiondef('public.decide_agency_property_correction(uuid,boolean,text)'::regprocedure) INTO d;
 d:=replace(d,'IF r.patch?''address'' AND NOT(r.patch?''lat'' OR r.patch?''lng'')','IF (r.patch?''address'' OR r.patch?''district'') AND NOT(r.patch?''lat'' OR r.patch?''lng'')');EXECUTE d;
 SELECT pg_get_functiondef('public.business_admin_dashboard()'::regprocedure) INTO d;
 d:=replace(d,'''corrections'',','''member_history'',(SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY created_at DESC),''[]'') FROM public.agency_member_audit h),''corrections'',');EXECUTE d;
END $$;
COMMIT;
