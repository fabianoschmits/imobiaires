BEGIN;
CREATE FUNCTION public.import_dashboard_stats() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT public.is_admin() THEN RAISE EXCEPTION 'Admin only';END IF;
 RETURN jsonb_build_object(
 'sources',(SELECT count(*) FROM public.import_sources WHERE enabled),
 'properties',(SELECT count(*) FROM public.properties WHERE origin='imported' AND status<>'import_merged'),
 'sale',(SELECT count(*) FROM public.offers WHERE origin='imported' AND deal_type='Venda' AND status IN('published','import_staged')),
 'rent',(SELECT count(*) FROM public.offers WHERE origin='imported' AND deal_type='Aluguel' AND status IN('published','import_staged')),
 'exact',(SELECT count(*) FROM public.properties WHERE origin='imported' AND lat IS NOT NULL AND location_precision IN('exact','manual')),
 'interpolated',(SELECT count(*) FROM public.properties WHERE origin='imported' AND lat IS NOT NULL AND location_precision='interpolated'),
 'approximate',(SELECT count(*) FROM public.properties WHERE origin='imported' AND lat IS NOT NULL AND location_precision IN('street','district')),
 'unknown',(SELECT count(*) FROM public.properties WHERE origin='imported' AND lat IS NULL),
 'duplicates',(SELECT count(*) FROM public.duplicate_candidates WHERE status='pending'),
 'errors',(SELECT count(DISTINCT source_id) FROM public.import_runs WHERE started_at>now()-interval '1 day' AND status IN('failed','suspect')),
 'lastSync',(SELECT max(finished_at) FROM public.import_runs),
 'new',(SELECT coalesce(sum(imported_count),0) FROM (SELECT DISTINCT ON(source_id) imported_count FROM public.import_runs ORDER BY source_id,started_at DESC) r),
 'updated',(SELECT coalesce(sum(updated_count),0) FROM (SELECT DISTINCT ON(source_id) updated_count FROM public.import_runs ORDER BY source_id,started_at DESC) r));
END $$;
REVOKE ALL ON FUNCTION public.import_dashboard_stats() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.import_dashboard_stats() TO authenticated;

-- Database-side defense in depth for provenance and manual coordinates.
CREATE FUNCTION public.guard_sync_provenance() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF auth.role()='service_role' OR public.is_admin() THEN RETURN NEW;END IF;
 IF NEW.origin<>'manual' THEN RAISE EXCEPTION 'Importer provenance is backend-only';END IF;
 IF TG_TABLE_NAME='offers' THEN
  IF NEW.external_listing_id IS NOT NULL OR NEW.source_url IS NOT NULL THEN RAISE EXCEPTION 'External offer fields are backend-only';END IF;
 ELSE
  IF NEW.location_provider IS NOT NULL OR NEW.location_locked OR NEW.metadata<>'{}'::jsonb THEN RAISE EXCEPTION 'Importer metadata is backend-only';END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER sync_properties_provenance BEFORE INSERT OR UPDATE ON public.properties FOR EACH ROW EXECUTE FUNCTION public.guard_sync_provenance();
CREATE TRIGGER sync_offers_provenance BEFORE INSERT OR UPDATE ON public.offers FOR EACH ROW EXECUTE FUNCTION public.guard_sync_provenance();
REVOKE ALL ON FUNCTION public.guard_sync_provenance() FROM PUBLIC;
COMMIT;
