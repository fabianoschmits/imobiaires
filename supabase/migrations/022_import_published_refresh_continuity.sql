BEGIN;
-- A running duplicate check is not itself a newly discovered contradiction.
-- Preserve published records during refresh; actual failure/candidates hide them.
DO $patch$ DECLARE def text;BEGIN
 SELECT pg_get_functiondef('public.sync_external_listing(text,uuid,jsonb,boolean)'::regprocedure) INTO def;
 def:=replace(def,'IF NOT (v->>''eligible'')::boolean THEN','IF NOT (v->>''eligible'')::boolean AND v->''blockers''<>''["verificacao_duplicidade_falhou"]''::jsonb THEN');EXECUTE def;
END $patch$;
CREATE OR REPLACE FUNCTION public.mark_import_duplicate_check(p_property_id text,p_success boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Backend only';END IF;
 UPDATE public.properties SET metadata=metadata||jsonb_build_object('duplicateCheck',CASE WHEN p_success THEN 'complete' ELSE 'failed' END,'duplicateCheckCompletedAt',now()) WHERE id=p_property_id AND origin='imported';
 v:=public.import_publication_check(p_property_id);
 IF NOT (v->>'eligible')::boolean THEN
  UPDATE public.properties SET status='import_staged' WHERE id=p_property_id AND origin='imported' AND status='published';
  UPDATE public.offers SET status='import_staged' WHERE property_id=p_property_id AND origin='imported' AND status='published';
 END IF;
END $$;
COMMIT;
