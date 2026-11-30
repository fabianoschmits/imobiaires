BEGIN;
CREATE FUNCTION public.import_commercial_reference(p_data jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN ref !~* '^[0-9a-f]{8}-[0-9a-f-]{27,}$' AND ref !~ 'https?://' AND length(ref) BETWEEN 1 AND 100 THEN ref ELSE NULL END FROM (
 SELECT coalesce(nullif(p_data->>'sourceReference',''),nullif(p_data->>'reference',''),nullif(p_data->>'ref_code',''),
 (SELECT nullif(trim(value),'') FROM jsonb_each_text(coalesce(p_data->'sourceFacts','{}')) WHERE lower(trim(key,' :')) IN('código','codigo','referência','referencia','ref','cód','cod','cód. do imóvel','codigo do imovel','código do imóvel') LIMIT 1),
 substring(p_data->>'title' FROM '^([0-9]{1,12})[ ]+-[ ]+')) AS ref)x;
$$;
REVOKE ALL ON FUNCTION public.import_commercial_reference(jsonb) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.project_offer_reference() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.origin='imported' AND NEW.external_listing_id IS NOT NULL THEN
  NEW.source_reference:=coalesce((SELECT public.import_commercial_reference(normalized_data) FROM public.external_listings WHERE id=NEW.external_listing_id),NEW.source_reference);
 END IF;RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.project_offer_reference() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER business_offer_reference BEFORE INSERT OR UPDATE ON public.offers FOR EACH ROW EXECUTE FUNCTION public.project_offer_reference();
UPDATE public.offers o SET source_reference=public.import_commercial_reference(e.normalized_data) FROM public.external_listings e WHERE o.external_listing_id=e.id AND o.origin='imported' AND public.import_commercial_reference(e.normalized_data) IS NOT NULL;
CREATE OR REPLACE FUNCTION public.public_agency_counts() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM (SELECT a.id AS agency_id,count(DISTINCT p.id) AS properties,count(DISTINCT o.id) FILTER(WHERE p.id IS NOT NULL AND o.deal_type='Venda') AS sale,count(DISTINCT o.id) FILTER(WHERE p.id IS NOT NULL AND o.deal_type='Aluguel') AS rent FROM public.agencies a JOIN public.import_sources s ON s.agency_id=a.id AND s.enabled LEFT JOIN public.offers o ON o.agency_id=a.id AND o.status='published' LEFT JOIN public.properties p ON p.id=o.property_id AND p.status='published' AND NOT p.is_demo WHERE a.status='active' AND NOT a.is_demo AND s.id IN('imobiliaria-venancio','urbaniza','hs','weber') GROUP BY a.id)x;
$$;
COMMIT;
