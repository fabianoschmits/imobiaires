BEGIN;
DO $$BEGIN PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);END $$;
-- This same point was verified in 19 source listings across different districts.
-- Keep it as evidence, never as an exact property position. Manual corrections are untouched.
UPDATE public.import_sources SET configuration=configuration||'{"rejectedCoordinates":[{"lat":-29.6245229,"lng":-52.1938854}]}'::jsonb WHERE id='imobiliaria-venancio';
WITH corrected AS (
 UPDATE public.properties p SET lat=NULL,lng=NULL,location_precision='unknown',location_provider=NULL,
 metadata=metadata||jsonb_build_object('rejectedLocation',jsonb_build_object('latitude',p.lat,'longitude',p.lng,'reason','source-default-point'),'latitude',NULL,'longitude',NULL,'locationPrecision','unknown','locationProvider',NULL,'coordinateEvidence',NULL)
 WHERE p.origin='imported' AND NOT p.location_locked AND p.location_provider='source'
 AND abs(p.lat-(-29.6245229))<0.000001 AND abs(p.lng-(-52.1938854))<0.000001
 AND EXISTS(SELECT 1 FROM public.external_listings l WHERE l.property_id=p.id AND l.source_id='imobiliaria-venancio') RETURNING p.id
) INSERT INTO public.geocoding_queue(property_id,address_hash) SELECT id,'source-default-point-rejected' FROM corrected
 ON CONFLICT(property_id) DO UPDATE SET status='pending',attempts=0,last_error='Coordenada padrão da fonte rejeitada; conferir endereço do imóvel',next_attempt_at=now();
COMMIT;
