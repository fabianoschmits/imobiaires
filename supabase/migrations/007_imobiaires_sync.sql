BEGIN;
ALTER TABLE public.properties
 ALTER COLUMN lat DROP NOT NULL, ALTER COLUMN lng DROP NOT NULL,
 ALTER COLUMN area DROP NOT NULL, ALTER COLUMN beds DROP NOT NULL,
 ALTER COLUMN front DROP NOT NULL, ALTER COLUMN depth DROP NOT NULL,
 ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'manual' CHECK(origin IN ('manual','imported')),
 ADD COLUMN IF NOT EXISTS location_precision text NOT NULL DEFAULT 'unknown' CHECK(location_precision IN ('exact','interpolated','street','district','unknown','manual')),
 ADD COLUMN IF NOT EXISTS location_provider text,
 ADD COLUMN IF NOT EXISTS location_locked boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}';
ALTER TABLE public.properties DROP CONSTRAINT properties_type_check;
ALTER TABLE public.properties ADD CONSTRAINT properties_type_check CHECK(type IN ('Terreno','Casa','Apartamento','Comercial','Rural','Outro'));
ALTER TABLE public.offers ALTER COLUMN price DROP NOT NULL,
 ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'manual' CHECK(origin IN ('manual','imported')),
 ADD COLUMN IF NOT EXISTS source_url text,
 ADD COLUMN IF NOT EXISTS previous_price numeric,
 ADD COLUMN IF NOT EXISTS last_seen_at timestamptz,
 ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}';
ALTER TABLE public.offers DROP CONSTRAINT offers_property_id_agency_id_key;
ALTER TABLE public.offers ADD CONSTRAINT offers_property_agency_deal_key UNIQUE(property_id,agency_id,deal_type);

CREATE TABLE public.import_sources(
 id text PRIMARY KEY CHECK(id ~ '^[a-z0-9-]+$'), agency_id uuid REFERENCES public.agencies(id), name text NOT NULL,
 website_url text NOT NULL CHECK(website_url ~ '^https://'), adapter_type text NOT NULL DEFAULT 'generic', platform text,
 feed_url text, enabled boolean NOT NULL DEFAULT false, configuration jsonb NOT NULL DEFAULT '{}',
 sync_interval_minutes integer NOT NULL DEFAULT 360 CHECK(sync_interval_minutes>=60),
 last_successful_sync timestamptz, last_attempt_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.import_runs(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),source_id text NOT NULL REFERENCES public.import_sources(id),
 status text NOT NULL DEFAULT 'running' CHECK(status IN ('running','complete','partial','failed','suspect')),
 started_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz,is_complete boolean NOT NULL DEFAULT false,
 discovered_count integer NOT NULL DEFAULT 0,imported_count integer NOT NULL DEFAULT 0,updated_count integer NOT NULL DEFAULT 0,
 unchanged_count integer NOT NULL DEFAULT 0,inactive_count integer NOT NULL DEFAULT 0,error_count integer NOT NULL DEFAULT 0,details jsonb NOT NULL DEFAULT '{}'
);
CREATE UNIQUE INDEX import_runs_one_running ON public.import_runs(source_id) WHERE status='running';
CREATE INDEX import_runs_source_date ON public.import_runs(source_id,started_at DESC);
CREATE TABLE public.external_listings(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),source_id text NOT NULL REFERENCES public.import_sources(id),agency_id uuid NOT NULL REFERENCES public.agencies(id),
 property_id text NOT NULL REFERENCES public.properties(id),external_id text NOT NULL,source_url text NOT NULL,canonical_url text NOT NULL,
 normalized_data jsonb NOT NULL,content_hash text NOT NULL,first_seen_at timestamptz NOT NULL DEFAULT now(),last_seen_at timestamptz NOT NULL DEFAULT now(),
 last_successful_run_id uuid REFERENCES public.import_runs(id),consecutive_missing_runs integer NOT NULL DEFAULT 0,
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','missing','inactive','sold','rented')),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),UNIQUE(source_id,external_id),UNIQUE(source_id,canonical_url)
);
CREATE INDEX external_listings_property ON public.external_listings(property_id);
CREATE INDEX external_listings_agency ON public.external_listings(agency_id);
CREATE INDEX external_listings_status ON public.external_listings(source_id,status,last_seen_at);
ALTER TABLE public.offers ADD COLUMN external_listing_id uuid REFERENCES public.external_listings(id);
CREATE UNIQUE INDEX offers_listing_deal ON public.offers(external_listing_id,deal_type) WHERE external_listing_id IS NOT NULL;
CREATE TABLE public.price_history(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,external_listing_id uuid NOT NULL REFERENCES public.external_listings(id),
 offer_id uuid NOT NULL REFERENCES public.offers(id),agency_id uuid NOT NULL REFERENCES public.agencies(id),deal_type text NOT NULL,
 old_price numeric,new_price numeric,currency text NOT NULL DEFAULT 'BRL',recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX price_history_offer_date ON public.price_history(offer_id,recorded_at DESC);
CREATE TABLE public.duplicate_candidates(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),property_a_id text NOT NULL REFERENCES public.properties(id),property_b_id text NOT NULL REFERENCES public.properties(id),
 confidence_score integer NOT NULL,evidence jsonb NOT NULL DEFAULT '{}',status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','rejected')),
 created_at timestamptz NOT NULL DEFAULT now(),reviewed_at timestamptz,reviewed_by uuid REFERENCES auth.users(id),
 CHECK(property_a_id<>property_b_id),UNIQUE(property_a_id,property_b_id)
);
CREATE TABLE public.geocoding_cache(
 address_hash text PRIMARY KEY,normalized_address text,latitude double precision,longitude double precision,returned_address text,provider text NOT NULL,
 precision text NOT NULL,confidence double precision,queried_at timestamptz NOT NULL DEFAULT now(),status text NOT NULL,expires_at timestamptz NOT NULL,external_id text
);
CREATE TABLE public.geocoding_queue(
 property_id text PRIMARY KEY REFERENCES public.properties(id),address_hash text NOT NULL,status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','done','failed')),
 attempts integer NOT NULL DEFAULT 0,next_attempt_at timestamptz NOT NULL DEFAULT now(),last_error text,updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX geocoding_queue_pending ON public.geocoding_queue(status,next_attempt_at);
CREATE TABLE public.import_errors(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,run_id uuid REFERENCES public.import_runs(id),source_id text REFERENCES public.import_sources(id),
 source_url text,error_type text NOT NULL,message text NOT NULL,details jsonb NOT NULL DEFAULT '{}',created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX import_errors_source_date ON public.import_errors(source_id,created_at DESC);
CREATE TABLE public.import_requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),source_id text REFERENCES public.import_sources(id),kind text NOT NULL DEFAULT 'sync' CHECK(kind IN ('sync','geocode')),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','processing','complete','failed')),requested_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
 requested_at timestamptz NOT NULL DEFAULT now(),started_at timestamptz,finished_at timestamptz,result jsonb NOT NULL DEFAULT '{}'
);
CREATE UNIQUE INDEX import_requests_no_duplicate ON public.import_requests(coalesce(source_id,''),kind) WHERE status IN ('queued','processing');
DO $$DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['import_sources','import_runs','external_listings','price_history','duplicate_candidates','geocoding_cache','geocoding_queue','import_errors','import_requests'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM anon,authenticated',t);
 EXECUTE format('GRANT ALL ON public.%I TO service_role',t);
 EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
 EXECUTE format('CREATE POLICY admin_read ON public.%I FOR SELECT TO authenticated USING(public.is_admin())',t);
 END LOOP;
END $$;
GRANT INSERT,UPDATE ON public.import_sources TO authenticated;
CREATE POLICY admin_sources_write ON public.import_sources FOR ALL TO authenticated USING(public.is_admin()) WITH CHECK(public.is_admin());
GRANT INSERT ON public.import_requests TO authenticated;
CREATE POLICY admin_request ON public.import_requests FOR INSERT TO authenticated WITH CHECK(public.is_admin() AND requested_by=auth.uid() AND status='queued' AND started_at IS NULL AND finished_at IS NULL);
GRANT USAGE,SELECT ON SEQUENCE public.price_history_id_seq, public.import_errors_id_seq TO service_role;

-- Backend-only function: never changes a manual property or a manual offer.
CREATE FUNCTION public.sync_external_listing(p_source_id text,p_run_id uuid,p_data jsonb,p_publish boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s public.import_sources%ROWTYPE;l public.external_listings%ROWTYPE;p public.properties%ROWTYPE;o public.offers%ROWTYPE;
 pid text;lid uuid;d text;amount numeric;vis text;changed boolean;is_new boolean;addrhash text;
BEGIN
 IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'Backend only';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_source_id,0));
 SELECT * INTO s FROM public.import_sources WHERE id=p_source_id AND enabled;
 IF s.id IS NULL OR s.agency_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.agencies WHERE id=s.agency_id AND status='active') THEN RAISE EXCEPTION 'Source or agency disabled';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.import_runs WHERE id=p_run_id AND source_id=s.id AND status='running') THEN RAISE EXCEPTION 'Invalid run';END IF;
 IF p_data->>'cityConfirmed'<>'true' OR p_data->>'city' IS NULL OR p_data->>'externalId' IS NULL OR jsonb_array_length(p_data->'deals')=0 THEN RAISE EXCEPTION 'Unconfirmed municipality or identity/deal missing';END IF;
 IF p_data->>'sourceUrl' !~ '^https?://' OR p_data->>'canonicalUrl' !~ '^https?://' THEN RAISE EXCEPTION 'Invalid listing URL';END IF;
 SELECT * INTO l FROM public.external_listings WHERE source_id=s.id AND (external_id=p_data->>'externalId' OR canonical_url=p_data->>'canonicalUrl') FOR UPDATE;
 is_new:=l.id IS NULL;changed:=is_new OR l.content_hash IS DISTINCT FROM p_data->>'contentHash';
 vis:=CASE WHEN p_publish AND coalesce((s.configuration->>'publish')::boolean,false) THEN 'published' ELSE 'import_staged' END;
 IF is_new THEN
  pid:=gen_random_uuid()::text;lid:=gen_random_uuid();
  INSERT INTO public.properties(id,title,type,deal,district,city,state,lat,lng,area,front,depth,beds,description,address,photo_url,photos,status,origin,metadata,location_precision,location_provider)
  VALUES(pid,p_data->>'title',p_data->>'propertyType',p_data->'deals'->>0,coalesce(p_data->>'district',''),'Venâncio Aires','RS',
   (p_data->>'latitude')::float8,(p_data->>'longitude')::float8,coalesce((p_data->>'privateArea')::float8,(p_data->>'builtArea')::float8,(p_data->>'totalArea')::float8,(p_data->>'landArea')::float8),
   (p_data->>'front')::float8,(p_data->>'depth')::float8,(p_data->>'bedrooms')::integer,coalesce(p_data->>'description',''),p_data->>'fullAddress',coalesce(p_data->>'coverPhoto',''),coalesce(p_data->'photos','[]'),vis,'imported',
   p_data||jsonb_build_object('primaryListingId',lid),coalesce(p_data->>'locationPrecision','unknown'),p_data->>'locationProvider');
  INSERT INTO public.external_listings(id,source_id,agency_id,property_id,external_id,source_url,canonical_url,normalized_data,content_hash,last_successful_run_id,status)
  VALUES(lid,s.id,s.agency_id,pid,p_data->>'externalId',p_data->>'sourceUrl',p_data->>'canonicalUrl',p_data,p_data->>'contentHash',p_run_id,p_data->>'status') RETURNING * INTO l;
 ELSE
  pid:=l.property_id;lid:=l.id;
  SELECT * INTO p FROM public.properties WHERE id=pid FOR UPDATE;
  IF changed AND p.origin='imported' AND p.metadata->>'primaryListingId'=lid::text THEN
   UPDATE public.properties SET title=p_data->>'title',type=p_data->>'propertyType',district=coalesce(p_data->>'district',''),
    area=coalesce((p_data->>'privateArea')::float8,(p_data->>'builtArea')::float8,(p_data->>'totalArea')::float8,(p_data->>'landArea')::float8),
    front=(p_data->>'front')::float8,depth=(p_data->>'depth')::float8,beds=(p_data->>'bedrooms')::integer,description=coalesce(p_data->>'description',''),address=p_data->>'fullAddress',photo_url=coalesce(p_data->>'coverPhoto',''),photos=coalesce(p_data->'photos','[]'),
    lat=CASE WHEN location_locked THEN lat ELSE (p_data->>'latitude')::float8 END,lng=CASE WHEN location_locked THEN lng ELSE (p_data->>'longitude')::float8 END,
    location_precision=CASE WHEN location_locked THEN location_precision ELSE p_data->>'locationPrecision' END,
    location_provider=CASE WHEN location_locked THEN location_provider ELSE p_data->>'locationProvider' END,
    metadata=p_data||jsonb_build_object('primaryListingId',lid) WHERE id=pid;
  END IF;
  UPDATE public.external_listings SET normalized_data=CASE WHEN changed THEN p_data ELSE normalized_data END,content_hash=p_data->>'contentHash',source_url=p_data->>'sourceUrl',last_seen_at=now(),last_successful_run_id=p_run_id,consecutive_missing_runs=0,status=p_data->>'status',updated_at=now() WHERE id=lid;
 END IF;
 FOR d IN SELECT jsonb_array_elements_text(p_data->'deals') LOOP
  IF d NOT IN ('Venda','Aluguel') THEN RAISE EXCEPTION 'Invalid deal';END IF;
  amount:=CASE WHEN d='Venda' THEN (p_data->>'salePrice')::numeric ELSE (p_data->>'rentPrice')::numeric END;
  IF amount<=0 THEN RAISE EXCEPTION 'Invalid price';END IF;
  SELECT * INTO o FROM public.offers WHERE property_id=pid AND agency_id=s.agency_id AND deal_type=d FOR UPDATE;
  IF o.id IS NOT NULL AND (o.origin<>'imported' OR o.external_listing_id IS DISTINCT FROM lid) THEN RAISE EXCEPTION 'Offer origin conflict';END IF;
  IF o.id IS NULL THEN
   INSERT INTO public.offers(property_id,agency_id,deal_type,price,status,origin,source_url,external_listing_id,last_seen_at)
   VALUES(pid,s.agency_id,d,amount,CASE WHEN p_data->>'status'='active' THEN vis ELSE 'inactive' END,'imported',p_data->>'sourceUrl',lid,now()) RETURNING * INTO o;
   IF amount IS NOT NULL THEN INSERT INTO public.price_history(external_listing_id,offer_id,agency_id,deal_type,new_price) VALUES(lid,o.id,s.agency_id,d,amount);END IF;
  ELSE
   IF o.price IS DISTINCT FROM amount THEN
    INSERT INTO public.price_history(external_listing_id,offer_id,agency_id,deal_type,old_price,new_price) VALUES(lid,o.id,s.agency_id,d,o.price,amount);
   END IF;
   UPDATE public.offers SET previous_price=CASE WHEN price IS DISTINCT FROM amount THEN price ELSE previous_price END,price=amount,last_seen_at=now(),source_url=p_data->>'sourceUrl',
    status=CASE WHEN p_data->>'status'<>'active' THEN 'inactive' WHEN status='published' THEN 'published' ELSE vis END WHERE id=o.id;
  END IF;
 END LOOP;
 UPDATE public.offers SET status='inactive' WHERE external_listing_id=lid AND origin='imported' AND NOT (p_data->'deals' ? deal_type);
 -- Preserve publication approval on repeat runs, but hide fully unavailable imported properties.
 UPDATE public.properties SET status=CASE WHEN EXISTS(SELECT 1 FROM public.offers WHERE property_id=pid AND status='published') THEN 'published' ELSE vis END WHERE id=pid AND origin='imported';
 IF p_data->>'status'<>'active' THEN UPDATE public.properties SET status='inactive' WHERE id=pid AND origin='imported' AND NOT EXISTS(SELECT 1 FROM public.offers WHERE property_id=pid AND status='published');END IF;
 addrhash:=md5(coalesce(p_data->>'street','')||'|'||coalesce(p_data->>'streetNumber','')||'|'||coalesce(p_data->>'complement','')||'|'||coalesce(p_data->>'district','')||'|'||coalesce(p_data->>'postalCode',''));
 IF (p_data->>'latitude') IS NULL AND NOT coalesce(p.location_locked,false) THEN
  INSERT INTO public.geocoding_queue(property_id,address_hash) VALUES(pid,addrhash)
  ON CONFLICT(property_id) DO UPDATE SET address_hash=excluded.address_hash,status=CASE WHEN geocoding_queue.address_hash<>excluded.address_hash THEN 'pending' ELSE geocoding_queue.status END,next_attempt_at=CASE WHEN geocoding_queue.address_hash<>excluded.address_hash THEN now() ELSE geocoding_queue.next_attempt_at END;
 END IF;
 UPDATE public.import_runs SET imported_count=imported_count+CASE WHEN is_new THEN 1 ELSE 0 END,updated_count=updated_count+CASE WHEN NOT is_new AND changed THEN 1 ELSE 0 END,unchanged_count=unchanged_count+CASE WHEN NOT changed THEN 1 ELSE 0 END WHERE id=p_run_id;
 RETURN jsonb_build_object('property_id',pid,'listing_id',lid,'new',is_new,'changed',changed);
END $$;
REVOKE ALL ON FUNCTION public.sync_external_listing(text,uuid,jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sync_external_listing(text,uuid,jsonb,boolean) TO service_role;

CREATE FUNCTION public.finish_import_run(p_run_id uuid,p_complete boolean,p_count integer,p_errors integer,p_details jsonb DEFAULT '{}')
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.import_runs%ROWTYPE;previous integer;safe boolean;st text;inactive integer:=0;
BEGIN
 IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'Backend only';END IF;
 SELECT * INTO r FROM public.import_runs WHERE id=p_run_id AND status='running' FOR UPDATE;
 IF r.id IS NULL THEN RAISE EXCEPTION 'Run not running';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(r.source_id,0));
 SELECT discovered_count INTO previous FROM public.import_runs WHERE source_id=r.source_id AND status='complete' ORDER BY started_at DESC LIMIT 1;
 safe:=p_complete AND p_errors=0 AND p_count>0 AND (previous IS NULL OR p_count>=previous*0.5);
 st:=CASE WHEN safe THEN 'complete' WHEN p_complete AND p_errors=0 THEN 'suspect' WHEN p_errors>0 AND p_count=0 THEN 'failed' ELSE 'partial' END;
 IF safe THEN
  UPDATE public.external_listings SET consecutive_missing_runs=consecutive_missing_runs+1,status=CASE WHEN consecutive_missing_runs+1>=3 THEN 'inactive' ELSE 'missing' END
   WHERE source_id=r.source_id AND last_successful_run_id IS DISTINCT FROM r.id AND status IN ('active','missing');
  UPDATE public.offers o SET status='inactive' FROM public.external_listings l WHERE o.external_listing_id=l.id AND l.source_id=r.source_id AND l.status='inactive' AND o.origin='imported' AND o.status<>'inactive';
  GET DIAGNOSTICS inactive=ROW_COUNT;
  UPDATE public.properties p SET status='inactive' WHERE p.origin='imported' AND EXISTS(SELECT 1 FROM public.external_listings l WHERE l.property_id=p.id AND l.source_id=r.source_id AND l.status='inactive') AND NOT EXISTS(SELECT 1 FROM public.offers o WHERE o.property_id=p.id AND o.status IN ('published','import_staged'));
  UPDATE public.import_sources SET last_successful_sync=now() WHERE id=r.source_id;
 END IF;
 UPDATE public.import_runs SET status=st,is_complete=safe,finished_at=now(),discovered_count=p_count,error_count=p_errors,inactive_count=inactive,details=p_details WHERE id=r.id;
 RETURN st;
END $$;
REVOKE ALL ON FUNCTION public.finish_import_run(uuid,boolean,integer,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finish_import_run(uuid,boolean,integer,integer,jsonb) TO service_role;

CREATE FUNCTION public.review_import_location(p_property_id text,p_lat double precision DEFAULT NULL,p_lng double precision DEFAULT NULL,p_retry boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin only';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.properties WHERE id=p_property_id AND origin='imported') THEN RAISE EXCEPTION 'Imported property required';END IF;
 IF p_retry THEN
  UPDATE public.properties SET location_locked=false WHERE id=p_property_id;
  INSERT INTO public.geocoding_queue(property_id,address_hash) VALUES(p_property_id,'retry') ON CONFLICT(property_id) DO UPDATE SET status='pending',next_attempt_at=now(),attempts=0;
 ELSE
  IF p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -29.85 AND -29.2 OR p_lng NOT BETWEEN -52.65 AND -51.8 THEN RAISE EXCEPTION 'Invalid local coordinates';END IF;
  UPDATE public.properties SET lat=p_lat,lng=p_lng,location_precision='manual',location_provider='admin',location_locked=true WHERE id=p_property_id;
  UPDATE public.geocoding_queue SET status='done' WHERE property_id=p_property_id;
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.review_import_location(text,float8,float8,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.review_import_location(text,float8,float8,boolean) TO authenticated;

CREATE FUNCTION public.review_import_duplicate(p_candidate_id uuid,p_confirm boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.duplicate_candidates%ROWTYPE;
BEGIN
 IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin only';END IF;
 SELECT * INTO c FROM public.duplicate_candidates WHERE id=p_candidate_id AND status='pending' FOR UPDATE;
 IF c.id IS NULL THEN RAISE EXCEPTION 'Candidate not pending';END IF;
 IF p_confirm THEN
  PERFORM id FROM public.properties WHERE id IN(c.property_a_id,c.property_b_id) ORDER BY id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.offers a JOIN public.offers b ON a.agency_id=b.agency_id AND a.deal_type=b.deal_type WHERE a.property_id=c.property_a_id AND b.property_id=c.property_b_id) THEN RAISE EXCEPTION 'Conflicting offers; review manually';END IF;
  IF EXISTS(SELECT 1 FROM public.offers WHERE property_id=c.property_b_id AND origin='manual') OR EXISTS(SELECT 1 FROM public.properties WHERE id=c.property_b_id AND origin='manual') THEN RAISE EXCEPTION 'Cannot overwrite a manual property';END IF;
  UPDATE public.offers SET property_id=c.property_a_id WHERE property_id=c.property_b_id AND origin='imported';
  UPDATE public.external_listings SET property_id=c.property_a_id WHERE property_id=c.property_b_id;
  UPDATE public.properties SET status='import_merged' WHERE id=c.property_b_id AND origin='imported';
 END IF;
 UPDATE public.duplicate_candidates SET status=CASE WHEN p_confirm THEN 'confirmed' ELSE 'rejected' END,reviewed_at=now(),reviewed_by=auth.uid() WHERE id=c.id;
END $$;
REVOKE ALL ON FUNCTION public.review_import_duplicate(uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.review_import_duplicate(uuid,boolean) TO authenticated;

CREATE FUNCTION public.publish_import_source(p_source_id text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n integer;
BEGIN
 IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin only';END IF;
 UPDATE public.import_sources SET configuration=configuration||'{"publish":true}' WHERE id=p_source_id;
 UPDATE public.offers o SET status='published' FROM public.external_listings l WHERE o.external_listing_id=l.id AND l.source_id=p_source_id AND l.status='active' AND o.origin='imported' AND o.status='import_staged';GET DIAGNOSTICS n=ROW_COUNT;
 UPDATE public.properties p SET status='published' WHERE p.origin='imported' AND p.status='import_staged' AND EXISTS(SELECT 1 FROM public.offers o WHERE o.property_id=p.id AND o.status='published');
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.publish_import_source(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.publish_import_source(text) TO authenticated;
-- Restrictive write policies preserve importer provenance even for agency members.
DO $$DECLARE t text; op text; BEGIN
 FOREACH t IN ARRAY ARRAY['properties','offers'] LOOP
  EXECUTE format('CREATE POLICY sync_origin_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.is_admin() OR origin=''manual'')',t);
  EXECUTE format('CREATE POLICY sync_origin_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (public.is_admin() OR origin=''manual'') WITH CHECK (public.is_admin() OR origin=''manual'')',t);
  EXECUTE format('CREATE POLICY sync_origin_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (public.is_admin() OR origin=''manual'')',t);
 END LOOP;
END $$;
CREATE INDEX properties_import_address ON public.properties((metadata->>'street'),(metadata->>'streetNumber')) WHERE origin='imported';
COMMIT;
