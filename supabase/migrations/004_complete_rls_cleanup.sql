-- Migration 004: Drop remaining legacy offer policies from schema.sql
BEGIN;

DROP POLICY IF EXISTS "Agency member or admin insert offer" ON public.offers;
DROP POLICY IF EXISTS "Agency member or admin update offer" ON public.offers;
DROP POLICY IF EXISTS "Agency member or admin delete offer" ON public.offers;

COMMIT;

