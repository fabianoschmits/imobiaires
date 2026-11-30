BEGIN;
-- Keep the existing column: a rural/land listing displays land area, not a small house on it.
-- All detailed measurements remain in metadata, with source evidence for later fields.
DO $$DECLARE definition text;old_expression text;new_expression text;
BEGIN
 SELECT pg_get_functiondef('public.sync_external_listing(text,uuid,jsonb,boolean)'::regprocedure) INTO definition;
 old_expression:='coalesce((p_data->>''privateArea'')::float8,(p_data->>''builtArea'')::float8,(p_data->>''totalArea'')::float8,(p_data->>''landArea'')::float8)';
 new_expression:='CASE WHEN p_data->>''propertyType'' IN(''Terreno'',''Rural'') THEN coalesce((p_data->>''landArea'')::float8,(p_data->>''totalArea'')::float8,(p_data->>''builtArea'')::float8,(p_data->>''privateArea'')::float8) ELSE '||old_expression||' END';
 IF (length(definition)-length(replace(definition,old_expression,'')))/length(old_expression)<>2 THEN RAISE EXCEPTION 'Unexpected Sync function: area expressions must be reviewed';END IF;
 EXECUTE replace(definition,old_expression,new_expression);
END $$;
REVOKE ALL ON FUNCTION public.sync_external_listing(text,uuid,jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sync_external_listing(text,uuid,jsonb,boolean) TO service_role;
COMMIT;
