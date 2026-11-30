BEGIN;
-- Admin publication is an explicit action; automated backend publication must
-- additionally respect each source's publication switch.
DO $patch$ DECLARE def text;BEGIN
 SELECT pg_get_functiondef('public.import_offer_blockers(uuid)'::regprocedure) INTO def;
 def:=replace(def,'IF s.id IS NULL OR NOT s.enabled THEN',
 'IF auth.role()=''service_role'' AND coalesce(s.configuration->>''publish'',''false'')<>''true'' THEN b:=b||''"publicacao_da_fonte_desabilitada"''::jsonb;END IF;
 IF l.property_id IS DISTINCT FROM o.property_id OR l.agency_id IS DISTINCT FROM s.agency_id OR o.source_url IS DISTINCT FROM l.source_url THEN b:=b||''"integridade_da_oferta"''::jsonb;END IF;
 IF s.id IS NULL OR NOT s.enabled THEN');EXECUTE def;
END $patch$;
COMMIT;
