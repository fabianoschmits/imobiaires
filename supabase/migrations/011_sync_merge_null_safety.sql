BEGIN;
CREATE OR REPLACE FUNCTION public.auto_merge_import_duplicate(p_candidate_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.duplicate_candidates%ROWTYPE;a public.properties%ROWTYPE;b public.properties%ROWTYPE;shared integer;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Backend only';END IF;
 SELECT * INTO c FROM public.duplicate_candidates WHERE id=p_candidate_id AND status='pending' FOR UPDATE;
 IF c.id IS NULL THEN RETURN false;END IF;
 PERFORM id FROM public.properties WHERE id IN(c.property_a_id,c.property_b_id) ORDER BY id FOR UPDATE;
 SELECT * INTO a FROM public.properties WHERE id=c.property_a_id;SELECT * INTO b FROM public.properties WHERE id=c.property_b_id;
 IF a.origin<>'imported' OR b.origin<>'imported' OR a.type NOT IN('Casa','Apartamento') OR a.type<>b.type THEN RETURN false;END IF;
 IF nullif(a.metadata->>'street','') IS NULL OR nullif(a.metadata->>'streetNumber','') IS NULL OR
  lower(a.metadata->>'street') IS DISTINCT FROM lower(b.metadata->>'street') OR a.metadata->>'streetNumber' IS DISTINCT FROM b.metadata->>'streetNumber' OR a.city<>b.city OR a.state<>b.state OR a.area IS NULL OR a.area IS DISTINCT FROM b.area OR
  a.metadata->>'complement' IS DISTINCT FROM b.metadata->>'complement' THEN RETURN false;END IF;
 IF a.type='Apartamento' AND nullif(a.metadata->>'complement','') IS NULL THEN RETURN false;END IF;
 IF a.beds IS NULL OR a.beds IS DISTINCT FROM b.beds OR a.metadata->>'bathrooms' IS NULL OR a.metadata->>'bathrooms' IS DISTINCT FROM b.metadata->>'bathrooms' OR a.metadata->>'parkingSpaces' IS NULL OR a.metadata->>'parkingSpaces' IS DISTINCT FROM b.metadata->>'parkingSpaces' THEN RETURN false;END IF;
 SELECT count(DISTINCT value) INTO shared FROM jsonb_array_elements_text(a.photos) WHERE b.photos ? value;
 IF shared<2 OR EXISTS(SELECT 1 FROM public.offers x JOIN public.offers y ON x.agency_id=y.agency_id AND x.deal_type=y.deal_type WHERE x.property_id=a.id AND y.property_id=b.id) OR EXISTS(SELECT 1 FROM public.offers WHERE property_id=b.id AND origin='manual') THEN RETURN false;END IF;
 UPDATE public.offers SET property_id=a.id WHERE property_id=b.id AND origin='imported';
 UPDATE public.external_listings SET property_id=a.id WHERE property_id=b.id;
 UPDATE public.properties SET status='import_merged' WHERE id=b.id;
 UPDATE public.duplicate_candidates SET status='confirmed',reviewed_at=now(),evidence=evidence||'{"automatic":true,"sharedPhotos":2}' WHERE id=c.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.auto_merge_import_duplicate(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.auto_merge_import_duplicate(uuid) TO service_role;
COMMIT;
