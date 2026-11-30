-- Only proven seed records are removed. Unknown manual entries remain private for review.
BEGIN;
CREATE TABLE public.business_cleanup_backups (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 created_at timestamptz NOT NULL DEFAULT now(),
 reason text NOT NULL,
 records jsonb NOT NULL
);
ALTER TABLE public.business_cleanup_backups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_cleanup_backups FROM anon, authenticated;
GRANT SELECT ON public.business_cleanup_backups TO authenticated;
CREATE POLICY cleanup_admin_read ON public.business_cleanup_backups FOR SELECT TO authenticated USING(public.is_admin());
DO $$
DECLARE ids text[]; agencies_ids uuid[]; imported_before bigint;
BEGIN
 SELECT count(*) INTO imported_before FROM public.properties WHERE origin='imported';
 SELECT coalesce(array_agg(p.id),'{}') INTO ids FROM public.properties p
 WHERE p.origin='manual' AND p.is_demo AND p.id=ANY(ARRAY['T01','T02','C03','T04','C05','A06','T07','C08','T09','M10','T11','C12'])
 AND p.description LIKE 'Exemplo de %'
 AND NOT EXISTS(SELECT 1 FROM public.external_listings e WHERE e.property_id=p.id)
 AND NOT EXISTS(SELECT 1 FROM public.offers o JOIN public.agencies a ON a.id=o.agency_id WHERE o.property_id=p.id AND (o.origin<>'manual' OR NOT a.is_demo));
 SELECT coalesce(array_agg(a.id),'{}') INTO agencies_ids FROM public.agencies a
 WHERE a.is_demo AND a.slug=ANY(ARRAY['horizonte-demo','raizes-demo','vertice-demo'])
 AND NOT EXISTS(SELECT 1 FROM public.import_sources s WHERE s.agency_id=a.id)
 AND NOT EXISTS(SELECT 1 FROM public.offers o WHERE o.agency_id=a.id AND NOT(o.property_id=ANY(ids)));
 INSERT INTO public.business_cleanup_backups(reason,records)
 SELECT 'verified_seed_removal',jsonb_build_object(
 'properties',(SELECT coalesce(jsonb_agg(to_jsonb(p)),'[]') FROM public.properties p WHERE id=ANY(ids)),
 'offers',(SELECT coalesce(jsonb_agg(to_jsonb(o)),'[]') FROM public.offers o WHERE property_id=ANY(ids)),
 'agencies',(SELECT coalesce(jsonb_agg(to_jsonb(a)),'[]') FROM public.agencies a WHERE id=ANY(agencies_ids)),
 'members',(SELECT coalesce(jsonb_agg(to_jsonb(m)),'[]') FROM public.agency_members m WHERE agency_id=ANY(agencies_ids)),
 'member_audit',(SELECT coalesce(jsonb_agg(to_jsonb(m)),'[]') FROM public.agency_member_audit m WHERE agency_id=ANY(agencies_ids)));
 DELETE FROM public.offers WHERE property_id=ANY(ids);
 DELETE FROM public.properties WHERE id=ANY(ids);
 DELETE FROM public.agency_member_audit WHERE agency_id=ANY(agencies_ids);
 DELETE FROM public.agencies WHERE id=ANY(agencies_ids);
 -- This lone manual entry is not proven fictional. Preserve it for administrator review.
 INSERT INTO public.business_cleanup_backups(reason,records)
 SELECT 'unconfirmed_manual_review',jsonb_build_object('property',to_jsonb(p),'offers',(SELECT jsonb_agg(to_jsonb(o)) FROM public.offers o WHERE o.property_id=p.id))
 FROM public.properties p WHERE p.id='a0d18e19-2b29-4704-97a9-a278d27ac78f' AND p.origin='manual' AND NOT p.is_demo;
 UPDATE public.properties SET status='staging',metadata=metadata||'{"businessReviewReason":"Cadastro manual sem evidência suficiente para confirmar anúncio real; preservado para revisão administrativa."}'
 WHERE id='a0d18e19-2b29-4704-97a9-a278d27ac78f' AND origin='manual' AND NOT is_demo;
 UPDATE public.offers SET status='staging' WHERE property_id='a0d18e19-2b29-4704-97a9-a278d27ac78f' AND origin='manual';
 IF (SELECT count(*) FROM public.properties WHERE origin='imported')<>imported_before THEN RAISE EXCEPTION 'Imported inventory changed'; END IF;
END $$;
COMMIT;
