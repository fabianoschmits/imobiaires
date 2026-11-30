BEGIN;
-- Private, reversible record of publication changes. Never exposed to the catalog.
CREATE TABLE public.import_publication_backups(
 property_id text PRIMARY KEY REFERENCES public.properties(id),captured_at timestamptz NOT NULL DEFAULT now(),
 property_data jsonb NOT NULL,offers_data jsonb NOT NULL
);
ALTER TABLE public.import_publication_backups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.import_publication_backups FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.import_publication_backups TO service_role;

CREATE FUNCTION public.import_offer_blockers(p_offer_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE o public.offers%ROWTYPE;l public.external_listings%ROWTYPE;s public.import_sources%ROWTYPE;b jsonb:='[]';d jsonb;host text;
BEGIN
 SELECT * INTO o FROM public.offers WHERE id=p_offer_id AND origin='imported';
 SELECT * INTO l FROM public.external_listings WHERE id=o.external_listing_id;
 SELECT * INTO s FROM public.import_sources WHERE id=l.source_id;
 d:=l.normalized_data;
 IF o.id IS NULL OR l.id IS NULL THEN RETURN '["integridade_da_oferta"]'::jsonb;END IF;
 IF s.id IS NULL OR NOT s.enabled THEN b:=b||'"fonte_desabilitada"'::jsonb;END IF;
 IF NOT EXISTS(SELECT 1 FROM public.agencies WHERE id=o.agency_id AND id=l.agency_id AND status='active') THEN b:=b||'"imobiliaria_inativa"'::jsonb;END IF;
 IF l.status NOT IN('active','missing') OR o.status NOT IN('import_staged','published') THEN b:=b||'"anuncio_indisponivel"'::jsonb;END IF;
 IF d->>'cityConfirmed' IS DISTINCT FROM 'true' OR lower(coalesce(d->>'city','')) NOT IN('venâncio aires','venancio aires') OR upper(coalesce(d->>'state','')) NOT IN('RS','RIO GRANDE DO SUL') THEN b:=b||'"municipio_nao_confirmado"'::jsonb;END IF;
 IF coalesce((d->>'municipalityConflict')::boolean,false) THEN b:=b||'"municipio_contraditorio"'::jsonb;END IF;
 IF nullif(trim(l.external_id),'') IS NULL OR nullif(trim(d->>'externalId'),'') IS NULL THEN b:=b||'"identidade_externa_invalida"'::jsonb;END IF;
 host:=lower(substring(s.website_url from '^https?://([^/]+)'));
 IF l.source_url !~ '^https?://[^[:space:]]+$' OR lower(substring(l.source_url from '^https?://([^/]+)')) IS DISTINCT FROM host OR l.source_url ~ '^https?://[^/]*@' THEN b:=b||'"link_original_invalido"'::jsonb;END IF;
 IF o.deal_type NOT IN('Venda','Aluguel') OR NOT coalesce(d->'deals' ? o.deal_type,false) THEN b:=b||'"modalidade_desconhecida"'::jsonb;END IF;
 IF o.price IS NULL AND NOT coalesce((d->'priceOnRequest'->>o.deal_type)::boolean,false) THEN b:=b||'"preco_ausente_sem_consulta_explicita"'::jsonb;
 ELSIF o.price<=0 THEN b:=b||'"preco_invalido"'::jsonb;END IF;
 RETURN b;
END $$;
REVOKE ALL ON FUNCTION public.import_offer_blockers(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.import_publication_check(p_property_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.properties%ROWTYPE;b jsonb:='[]';w jsonb:='[]';offer_errors jsonb;good integer;land boolean;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' AND NOT public.is_admin() THEN RAISE EXCEPTION 'Admin/backend only';END IF;
 SELECT * INTO p FROM public.properties WHERE id=p_property_id AND origin='imported';
 IF p.id IS NULL THEN RETURN '{"eligible":false,"blockers":["imovel_importado_nao_encontrado"],"warnings":[]}'::jsonb;END IF;
 IF coalesce((p.metadata->>'publicationBlocked')::boolean,false) OR p.status='import_merged' THEN b:=b||'"bloqueado_pelo_administrador"'::jsonb;END IF;
 IF nullif(trim(p.title),'') IS NULL THEN b:=b||'"titulo_ausente"'::jsonb;END IF;
 IF p.metadata->>'cityConfirmed' IS DISTINCT FROM 'true' THEN b:=b||'"municipio_nao_confirmado"'::jsonb;END IF;
 IF coalesce((p.metadata->>'municipalityConflict')::boolean,false) THEN b:=b||'"municipio_contraditorio"'::jsonb;END IF;
 IF p.metadata->>'duplicateCheck'='failed' THEN b:=b||'"verificacao_duplicidade_falhou"'::jsonb;END IF;
 IF EXISTS(SELECT 1 FROM public.duplicate_candidates WHERE status='pending' AND p.id IN(property_a_id,property_b_id)) THEN b:=b||'"possivel_duplicidade"'::jsonb;END IF;
 SELECT count(*) FILTER(WHERE jsonb_array_length(public.import_offer_blockers(o.id))=0),coalesce(jsonb_agg(public.import_offer_blockers(o.id)),'[]') INTO good,offer_errors FROM public.offers o WHERE o.property_id=p.id AND o.origin='imported';
 IF good=0 THEN
  SELECT b||coalesce(jsonb_agg(DISTINCT x.value),'["sem_oferta_elegivel"]') INTO b FROM jsonb_array_elements(offer_errors) a CROSS JOIN LATERAL jsonb_array_elements(a.value) x;
 END IF;
 land:=p.type IN('Terreno','Rural');
 IF nullif(trim(p.metadata->>'street'),'') IS NULL OR nullif(trim(p.metadata->>'streetNumber'),'') IS NULL THEN w:=w||'"endereco"'::jsonb;END IF;
 IF nullif(trim(p.district),'') IS NULL THEN w:=w||'"bairro"'::jsonb;END IF;
 IF p.area IS NULL THEN w:=w||'"metragem"'::jsonb;END IF;
 IF NOT land AND p.beds IS NULL THEN w:=w||'"dormitorios"'::jsonb;END IF;
 IF NOT land AND p.metadata->'characteristics'->>'bathrooms' IS NULL AND p.metadata->>'bathrooms' IS NULL THEN w:=w||'"banheiros"'::jsonb;END IF;
 IF NOT land AND p.metadata->'characteristics'->>'parkingSpaces' IS NULL AND p.metadata->>'parkingSpaces' IS NULL THEN w:=w||'"garagem"'::jsonb;END IF;
 IF jsonb_array_length(coalesce(p.photos,'[]'))=0 THEN w:=w||'"fotos"'::jsonb;END IF;
 IF nullif(trim(p.description),'') IS NULL THEN w:=w||'"descricao"'::jsonb;END IF;
 IF p.lat IS NULL OR p.location_precision='unknown' THEN w:=w||'"localizacao"'::jsonb;END IF;
 RETURN jsonb_build_object('eligible',jsonb_array_length(b)=0,'blockers',b,'warnings',w);
END $$;
REVOKE ALL ON FUNCTION public.import_publication_check(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.import_publication_check(text) TO authenticated,service_role;

CREATE FUNCTION public.publish_eligible_imports(p_limit integer DEFAULT 100,p_after text DEFAULT '') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.properties%ROWTYPE;v jsonb;n integer:=0;published integer:=0;blocked integer:=0;last_id text:=p_after;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' AND NOT public.is_admin() THEN RAISE EXCEPTION 'Admin/backend only';END IF;
 IF p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Batch must be 1..100';END IF;
 FOR p IN SELECT * FROM public.properties WHERE origin='imported' AND id>p_after AND status IN('import_staged','published','inactive') ORDER BY id LIMIT p_limit FOR UPDATE LOOP
  n:=n+1;last_id:=p.id;
  INSERT INTO public.import_publication_backups(property_id,property_data,offers_data) VALUES(p.id,to_jsonb(p),coalesce((SELECT jsonb_agg(to_jsonb(o)) FROM public.offers o WHERE property_id=p.id),'[]')) ON CONFLICT DO NOTHING;
  v:=public.import_publication_check(p.id);
  IF (v->>'eligible')::boolean THEN
   UPDATE public.offers o SET status='published' WHERE o.property_id=p.id AND o.origin='imported' AND jsonb_array_length(public.import_offer_blockers(o.id))=0;
   -- Invalid sibling offers must never become publicly visible.
   UPDATE public.offers o SET status='import_staged' WHERE o.property_id=p.id AND o.origin='imported' AND o.status='published' AND jsonb_array_length(public.import_offer_blockers(o.id))>0;
   UPDATE public.properties SET status='published',metadata=metadata||jsonb_build_object('publication_check',v,'publicationCheckedAt',now()) WHERE id=p.id;
   published:=published+1;
  ELSE
   UPDATE public.offers SET status='import_staged' WHERE property_id=p.id AND origin='imported' AND status='published';
   UPDATE public.properties SET status=CASE WHEN status='inactive' THEN status ELSE 'import_staged' END,metadata=metadata||jsonb_build_object('publication_check',v,'publicationCheckedAt',now()) WHERE id=p.id;
   blocked:=blocked+1;
  END IF;
 END LOOP;
 RETURN jsonb_build_object('processed',n,'published',published,'blocked',blocked,'next_after',last_id,'remaining',EXISTS(SELECT 1 FROM public.properties WHERE origin='imported' AND status IN('import_staged','published','inactive') AND id>last_id));
END $$;
REVOKE ALL ON FUNCTION public.publish_eligible_imports(integer,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.publish_eligible_imports(integer,text) TO authenticated,service_role;

CREATE FUNCTION public.set_import_publication_block(p_property_id text,p_blocked boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin only';END IF;
 UPDATE public.properties SET metadata=metadata||jsonb_build_object('publicationBlocked',p_blocked),status=CASE WHEN p_blocked THEN 'import_staged' ELSE status END WHERE id=p_property_id AND origin='imported';
 IF p_blocked THEN UPDATE public.offers SET status='import_staged' WHERE property_id=p_property_id AND origin='imported' AND status='published';END IF;
END $$;
REVOKE ALL ON FUNCTION public.set_import_publication_block(text,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.set_import_publication_block(text,boolean) TO authenticated;

-- Retain admin fields while allowing metadata enrichment and publication warnings.
CREATE OR REPLACE FUNCTION public.preserve_admin_import_corrections() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF OLD.origin='imported' AND NOT public.is_admin() THEN
  IF OLD.metadata ? 'admin_review' THEN
   NEW:=jsonb_populate_record(NEW,OLD.metadata->'admin_review'->'fields');
   NEW.metadata:=NEW.metadata||jsonb_build_object('admin_review',OLD.metadata->'admin_review');
  END IF;
  IF OLD.metadata ? 'publicationBlocked' THEN NEW.metadata:=NEW.metadata||jsonb_build_object('publicationBlocked',OLD.metadata->'publicationBlocked');END IF;
  IF OLD.metadata ? 'adminCharacteristics' THEN NEW.metadata:=NEW.metadata||jsonb_build_object('adminCharacteristics',OLD.metadata->'adminCharacteristics','characteristics',coalesce(NEW.metadata->'characteristics','{}')||(OLD.metadata->'adminCharacteristics'));END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.review_import_property(p_property_id text,p_data jsonb,p_publish boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.properties%ROWTYPE;fields jsonb;lat float8;lng float8;v jsonb;c jsonb;
BEGIN
 IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin only';END IF;
 SELECT * INTO p FROM public.properties WHERE id=p_property_id AND origin='imported' AND status<>'import_merged' FOR UPDATE;
 IF p.id IS NULL THEN RAISE EXCEPTION 'Imported property not found';END IF;
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR length(coalesce(p_data->>'title',''))>300 OR length(coalesce(p_data->>'description',''))>30000 THEN RAISE EXCEPTION 'Invalid data';END IF;
 IF p_data->>'type' NOT IN('Terreno','Casa','Apartamento','Comercial','Rural','Outro') THEN RAISE EXCEPTION 'Invalid type';END IF;
 IF (p_data->>'area')::numeric<0 OR (p_data->>'beds')::numeric<0 OR (p_data->>'beds')::numeric<>trunc((p_data->>'beds')::numeric) THEN RAISE EXCEPTION 'Invalid area/beds';END IF;
 lat:=(p_data->>'lat')::float8;lng:=(p_data->>'lng')::float8;
 fields:=jsonb_build_object('title',trim(coalesce(p_data->>'title','')),'type',p_data->>'type','address',trim(coalesce(p_data->>'address','')),'district',trim(coalesce(p_data->>'district','')),'description',coalesce(p_data->>'description',''),'area',(p_data->>'area')::float8,'beds',(p_data->>'beds')::integer);
 IF coalesce((p_data->>'confirm_location')::boolean,false) THEN
  IF lat IS NULL OR lng IS NULL OR NOT public.sync_point_in_municipality(lat,lng) THEN RAISE EXCEPTION 'Invalid location';END IF;
  fields:=fields||jsonb_build_object('lat',lat,'lng',lng,'location_precision','manual','location_provider','admin','location_locked',true);
 ELSIF lat IS DISTINCT FROM p.lat OR lng IS DISTINCT FROM p.lng THEN RAISE EXCEPTION 'Confirm location change';END IF;
 c:=coalesce(p_data->'characteristics',p.metadata->'characteristics','{}');
 IF jsonb_typeof(c)<>'object' OR octet_length(c::text)>20000 THEN RAISE EXCEPTION 'Invalid characteristics';END IF;
 p:=jsonb_populate_record(p,fields);
 UPDATE public.properties SET title=p.title,type=p.type,address=p.address,district=p.district,description=p.description,area=p.area,beds=p.beds,lat=p.lat,lng=p.lng,location_precision=p.location_precision,location_provider=p.location_provider,location_locked=p.location_locked,
 metadata=metadata||jsonb_build_object('characteristics',c,'adminCharacteristics',c,'admin_review',jsonb_build_object('fields',coalesce(metadata->'admin_review'->'fields','{}')||fields,'reviewed_at',now(),'reviewed_by',auth.uid())) WHERE id=p.id;
 v:=public.import_publication_check(p.id);
 IF p_publish THEN
  IF NOT (v->>'eligible')::boolean THEN RAISE EXCEPTION 'Publication blocked: %',v->'blockers';END IF;
  INSERT INTO public.import_publication_backups(property_id,property_data,offers_data) VALUES(p.id,to_jsonb(p),coalesce((SELECT jsonb_agg(to_jsonb(o)) FROM public.offers o WHERE property_id=p.id),'[]')) ON CONFLICT DO NOTHING;
  UPDATE public.offers o SET status='published' WHERE o.property_id=p.id AND o.origin='imported' AND jsonb_array_length(public.import_offer_blockers(o.id))=0;
  UPDATE public.properties SET status='published' WHERE id=p.id;
 END IF;
 RETURN jsonb_build_object('id',p.id,'published',p_publish,'publication_check',v);
END $$;

-- Remove the old unrestricted source publisher. Its UI delegates to safe batches.
CREATE OR REPLACE FUNCTION public.publish_import_source(p_source_id text) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin only';END IF;
 RAISE EXCEPTION 'Use publish_eligible_imports to validate each property';
END $$;

-- Existing queue response gets the same authoritative validation as publishing.
DO $patch$ DECLARE def text;BEGIN
 SELECT pg_get_functiondef('public.import_review_queue(text,text,text,integer)'::regprocedure) INTO def;
 def:=replace(def,'''geocoding_error'',','''publication_check'',public.import_publication_check(p.id),''geocoding_error'',');
 EXECUTE def;
END $patch$;
COMMIT;
