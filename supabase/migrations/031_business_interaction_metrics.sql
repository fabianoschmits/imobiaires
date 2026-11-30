BEGIN;
-- General property views have no agency attribution, especially on shared properties.
CREATE TABLE public.property_daily_stats(day date NOT NULL,property_id text NOT NULL REFERENCES public.properties ON DELETE CASCADE,count bigint NOT NULL DEFAULT 0,PRIMARY KEY(day,property_id));
ALTER TABLE public.property_daily_stats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.property_daily_stats FROM anon,authenticated;
GRANT ALL ON public.property_daily_stats TO service_role;
ALTER FUNCTION public.record_business_event(text,uuid,uuid,text) RENAME TO record_agency_business_event_internal;
REVOKE ALL ON FUNCTION public.record_agency_business_event_internal(text,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.record_business_event(p_metric text,p_agency_id uuid DEFAULT NULL,p_offer_id uuid DEFAULT NULL,p_property_id text DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE headers jsonb;fp text;
BEGIN
 IF p_metric='property_view' AND p_offer_id IS NULL AND p_agency_id IS NULL THEN
  IF NOT EXISTS(SELECT 1 FROM public.properties WHERE id=p_property_id AND status='published' AND NOT is_demo) THEN RETURN false;END IF;
  headers:=coalesce(nullif(current_setting('request.headers',true),'')::jsonb,'{}');
  fp:=md5(coalesce(headers->>'x-forwarded-for',headers->>'x-real-ip','unknown')||date_trunc('hour',now())::text||'property_view'||p_property_id);
  DELETE FROM public.business_event_dedup WHERE expires_at<now();
  INSERT INTO public.business_event_dedup VALUES(fp,now()+interval '2 hours') ON CONFLICT DO NOTHING;IF NOT FOUND THEN RETURN false;END IF;
  INSERT INTO public.property_daily_stats VALUES(current_date,p_property_id,1) ON CONFLICT(day,property_id) DO UPDATE SET count=property_daily_stats.count+1;RETURN true;
 END IF;
 RETURN public.record_agency_business_event_internal(p_metric,p_agency_id,p_offer_id,p_property_id);
END $$;
REVOKE ALL ON FUNCTION public.record_business_event(text,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_business_event(text,uuid,uuid,text) TO anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.get_agency_business_stats(p_agency_id uuid,p_days integer DEFAULT 30) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE days integer:=least(greatest(p_days,1),365);
BEGIN
 IF NOT public.has_agency_role(p_agency_id) THEN RAISE EXCEPTION 'Not authorized';END IF;
 RETURN jsonb_build_object('days',days,
 'daily',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY date),'[]') FROM (SELECT day AS date,metric,sum(count) count FROM public.business_event_daily WHERE agency_id=p_agency_id AND day>=current_date-days+1 GROUP BY day,metric)x),
 'totals',(SELECT coalesce(jsonb_object_agg(metric,n),'{}') FROM (SELECT metric,sum(count) n FROM public.business_event_daily WHERE agency_id=p_agency_id AND day>=current_date-days+1 GROUP BY metric)x),
 'top_offers',(SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]') FROM (SELECT o.id AS offer_id,p.id AS property_id,p.title,sum(d.count) AS views FROM public.business_event_daily d JOIN public.offers o ON o.id::text=d.offer_key AND o.agency_id=p_agency_id JOIN public.properties p ON p.id=o.property_id WHERE d.agency_id=p_agency_id AND d.day>=current_date-days+1 AND d.metric='offer_view' GROUP BY o.id,p.id,p.title ORDER BY views DESC,o.id LIMIT 5)x));
END $$;
COMMIT;
