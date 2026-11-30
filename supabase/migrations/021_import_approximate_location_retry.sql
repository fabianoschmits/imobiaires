BEGIN;
DO $patch$ DECLARE def text;BEGIN
 SELECT pg_get_functiondef('public.sync_external_listing(text,uuid,jsonb,boolean)'::regprocedure) INTO def;
 def:=replace(def,'RETURN result;',
 'IF coalesce(data->>''locationPrecision'',''unknown'') NOT IN(''exact'',''manual'') AND NOT EXISTS(SELECT 1 FROM public.properties WHERE id=pid AND location_locked) THEN
 INSERT INTO public.geocoding_queue(property_id,address_hash)
 VALUES(pid,md5(coalesce(data->>''street'','''')||''|''||coalesce(data->>''streetNumber'','''')||''|''||coalesce(data->>''complement'','''')||''|''||coalesce(data->>''district'','''')||''|''||coalesce(data->>''postalCode'','''')))
 ON CONFLICT(property_id) DO UPDATE SET address_hash=excluded.address_hash,status=CASE WHEN geocoding_queue.address_hash<>excluded.address_hash THEN ''pending'' ELSE geocoding_queue.status END,next_attempt_at=CASE WHEN geocoding_queue.address_hash<>excluded.address_hash THEN now() ELSE geocoding_queue.next_attempt_at END;
 END IF;
 RETURN result;');EXECUTE def;
END $patch$;
COMMIT;
