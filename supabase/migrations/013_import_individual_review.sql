BEGIN;
-- A separate admin page, with server-side authorization and pagination.
CREATE FUNCTION public.import_review_queue(p_status text DEFAULT 'pending',p_source text DEFAULT '',p_search text DEFAULT '',p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE result jsonb;
BEGIN
 IF NOT public.is_admin() THEN RAISE EXCEPTION 'Acesso exclusivo do administrador';END IF;
 IF p_status NOT IN('pending','issues','published','all') OR p_offset<0 THEN RAISE EXCEPTION 'Filtro inválido';END IF;
 WITH matching AS (
  SELECT p.*,EXISTS(SELECT 1 FROM public.duplicate_candidates d WHERE d.status='pending' AND p.id IN(d.property_a_id,d.property_b_id)) AS duplicate_pending
  FROM public.properties p WHERE p.origin='imported' AND p.status<>'import_merged'
  AND (p_status IN('all','issues') OR p_status='pending' AND p.status='import_staged' OR p_status='published' AND p.status='published')
  AND (coalesce(p_source,'')='' OR EXISTS(SELECT 1 FROM public.external_listings l WHERE l.property_id=p.id AND l.source_id=p_source))
  AND (coalesce(p_search,'')='' OR position(lower(p_search) IN lower(p.title||' '||coalesce(p.address,'')||' '||coalesce(p.district,'')))>0)
 ), filtered AS (
  SELECT * FROM matching p WHERE p_status<>'issues' OR nullif(trim(p.title),'') IS NULL OR nullif(trim(p.address),'') IS NULL OR nullif(trim(p.district),'') IS NULL
  OR p.type='Outro' OR p.lat IS NULL OR p.lng IS NULL OR p.location_precision NOT IN('exact','manual') OR p.duplicate_pending
  OR NOT EXISTS(SELECT 1 FROM public.offers o JOIN public.external_listings l ON l.id=o.external_listing_id WHERE o.property_id=p.id AND o.origin='imported' AND o.status IN('published','import_staged') AND l.status='active')
 ), page AS (
  SELECT * FROM filtered ORDER BY created_at DESC,id LIMIT 30 OFFSET p_offset
 ) SELECT jsonb_build_object('total',(SELECT count(*) FROM filtered),'rows',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object(
  'offers',coalesce((SELECT jsonb_agg(to_jsonb(o)||jsonb_build_object('agency_name',a.name)) FROM public.offers o JOIN public.agencies a ON a.id=o.agency_id WHERE o.property_id=p.id AND o.origin='imported'),'[]'::jsonb),
  'listings',coalesce((SELECT jsonb_agg(jsonb_build_object('source_id',l.source_id,'source_url',l.source_url,'status',l.status)) FROM public.external_listings l WHERE l.property_id=p.id),'[]'::jsonb),
  'geocoding_error',(SELECT q.last_error FROM public.geocoding_queue q WHERE q.property_id=p.id)
 ) ORDER BY p.created_at DESC,p.id) FROM page p),'[]'::jsonb)) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.import_review_queue(text,text,text,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.import_review_queue(text,text,text,integer) TO authenticated;

-- Only explicitly corrected fields are protected; availability still follows the source.
CREATE FUNCTION public.preserve_admin_import_corrections() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF OLD.origin='imported' AND NOT public.is_admin() AND OLD.metadata ? 'admin_review' THEN
  NEW:=jsonb_populate_record(NEW,OLD.metadata->'admin_review'->'fields');
  NEW.metadata:=NEW.metadata||jsonb_build_object('admin_review',OLD.metadata->'admin_review');
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.preserve_admin_import_corrections() FROM PUBLIC;
CREATE TRIGGER sync_admin_corrections BEFORE UPDATE ON public.properties FOR EACH ROW EXECUTE FUNCTION public.preserve_admin_import_corrections();

CREATE FUNCTION public.review_import_property(p_property_id text,p_data jsonb,p_publish boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE p public.properties%ROWTYPE;fields jsonb;lat float8;lng float8;active_count integer;
BEGIN
 IF NOT public.is_admin() THEN RAISE EXCEPTION 'Acesso exclusivo do administrador';END IF;
 SELECT * INTO p FROM public.properties WHERE id=p_property_id AND origin='imported' AND status<>'import_merged' FOR UPDATE;
 IF p.id IS NULL THEN RAISE EXCEPTION 'Imóvel importado não encontrado';END IF;
 IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR length(coalesce(p_data->>'title',''))>300 OR length(coalesce(p_data->>'description',''))>30000 THEN RAISE EXCEPTION 'Dados inválidos';END IF;
 IF p_data->>'type' IS NULL OR p_data->>'type' NOT IN('Terreno','Casa','Apartamento','Comercial','Rural','Outro') THEN RAISE EXCEPTION 'Tipo de imóvel inválido';END IF;
 IF (p_data->>'area')::numeric<0 OR (p_data->>'beds')::numeric<0 OR (p_data->>'beds')::numeric<>trunc((p_data->>'beds')::numeric) THEN RAISE EXCEPTION 'Área ou quartos inválidos';END IF;
 lat:=(p_data->>'lat')::float8;lng:=(p_data->>'lng')::float8;
 IF (lat IS NULL)<>(lng IS NULL) THEN RAISE EXCEPTION 'Informe latitude e longitude juntas';END IF;
 IF lat IS NOT NULL AND NOT public.sync_point_in_municipality(lat,lng) THEN RAISE EXCEPTION 'O marcador deve ficar dentro de Venâncio Aires. Confira a posição no mapa';END IF;
 fields:=jsonb_build_object('title',trim(coalesce(p_data->>'title','')),'type',p_data->>'type','address',trim(coalesce(p_data->>'address','')),'district',trim(coalesce(p_data->>'district','')),'description',coalesce(p_data->>'description',''),'area',(p_data->>'area')::float8,'beds',(p_data->>'beds')::integer);
 -- Mark coordinates as manual only when the admin explicitly confirms the marker.
 IF coalesce((p_data->>'confirm_location')::boolean,false) THEN
  IF lat IS NULL THEN RAISE EXCEPTION 'Marque a localização antes de confirmar';END IF;
  fields:=fields||jsonb_build_object('lat',lat,'lng',lng,'location_precision','manual','location_provider','admin','location_locked',true);
 ELSIF lat IS DISTINCT FROM p.lat OR lng IS DISTINCT FROM p.lng THEN RAISE EXCEPTION 'Confirme o marcador antes de salvar a nova posição';
 END IF;
 p:=jsonb_populate_record(p,fields);
 IF p_publish OR p.status='published' THEN
  IF nullif(p.title,'') IS NULL OR nullif(p.address,'') IS NULL OR nullif(p.district,'') IS NULL OR p.type='Outro' THEN RAISE EXCEPTION 'Corrija título, endereço, bairro e tipo antes de publicar';END IF;
  IF p.lat IS NULL OR p.lng IS NULL OR p.location_precision NOT IN('exact','manual') OR NOT public.sync_point_in_municipality(p.lat,p.lng) THEN RAISE EXCEPTION 'Confirme a localização no mapa antes de publicar';END IF;
  IF EXISTS(SELECT 1 FROM public.duplicate_candidates WHERE status='pending' AND p.id IN(property_a_id,property_b_id)) THEN RAISE EXCEPTION 'Resolva a possível duplicidade antes de publicar';END IF;
  -- The property row lock serializes with sync; never lock listings after it.
  PERFORM id FROM public.offers WHERE property_id=p.id ORDER BY id FOR UPDATE;
  SELECT count(*) INTO active_count FROM public.offers o JOIN public.external_listings l ON l.id=o.external_listing_id JOIN public.import_sources s ON s.id=l.source_id JOIN public.agencies a ON a.id=o.agency_id
   WHERE o.property_id=p.id AND o.origin='imported' AND o.status IN('import_staged','published') AND l.status='active' AND a.status='active';
  IF active_count=0 THEN RAISE EXCEPTION 'Nenhuma oferta ativa disponível para publicar';END IF;
 END IF;
 UPDATE public.properties SET title=p.title,type=p.type,address=p.address,district=p.district,description=p.description,area=p.area,beds=p.beds,
  lat=p.lat,lng=p.lng,location_precision=p.location_precision,location_provider=p.location_provider,location_locked=p.location_locked,
  metadata=metadata||jsonb_build_object('admin_review',jsonb_build_object('fields',coalesce(metadata->'admin_review'->'fields','{}'::jsonb)||fields,'reviewed_at',now(),'reviewed_by',auth.uid())),
  status=CASE WHEN p_publish THEN 'published' ELSE status END WHERE id=p.id;
 IF p.location_locked THEN UPDATE public.geocoding_queue SET status='done',last_error=NULL WHERE property_id=p.id;END IF;
 IF p_publish THEN
  UPDATE public.offers o SET status='published' FROM public.external_listings l,public.agencies a WHERE o.property_id=p.id AND o.external_listing_id=l.id AND o.agency_id=a.id AND a.status='active' AND l.status='active' AND o.origin='imported' AND o.status='import_staged';
 END IF;
 RETURN jsonb_build_object('id',p.id,'published',p_publish);
END $$;
REVOKE ALL ON FUNCTION public.review_import_property(text,jsonb,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.review_import_property(text,jsonb,boolean) TO authenticated;
COMMIT;
