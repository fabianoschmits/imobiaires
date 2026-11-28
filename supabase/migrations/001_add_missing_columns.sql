-- Migration: add missing columns to agencies and properties tables
-- Run this in the Supabase SQL editor: https://supabase.com/dashboard/project/kuurvwlacceazxojdqnq/sql

-- 1. Add logo_url to agencies (for agency logo upload)
ALTER TABLE agencies ADD COLUMN IF NOT EXISTS logo_url text;

-- 2. Add address to properties (for address search field on the map)
ALTER TABLE properties ADD COLUMN IF NOT EXISTS address text;

-- 3. Add ref_code to properties (for custom reference codes in future)
ALTER TABLE properties ADD COLUMN IF NOT EXISTS ref_code text;

-- 4. RLS policies — ensure authenticated users can:
--    a) INSERT into agencies (createAgency)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename='agencies' AND policyname='Users can insert their own agency'
  ) THEN
    CREATE POLICY "Users can insert their own agency" ON agencies
      FOR INSERT TO authenticated WITH CHECK (true);
  END IF;
END $$;

--    b) UPDATE their own agency
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename='agencies' AND policyname='Owners can update agency'
  ) THEN
    CREATE POLICY "Owners can update agency" ON agencies
      FOR UPDATE TO authenticated
      USING (
        id IN (
          SELECT agency_id FROM agency_members WHERE user_id = auth.uid()
        )
      );
  END IF;
END $$;

--    c) INSERT into agency_members (addMember on signup)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename='agency_members' AND policyname='Users can insert own membership'
  ) THEN
    CREATE POLICY "Users can insert own membership" ON agency_members
      FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
  END IF;
END $$;

--    d) SELECT agency_members (getMyAgency)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename='agency_members' AND policyname='Users can read own memberships'
  ) THEN
    CREATE POLICY "Users can read own memberships" ON agency_members
      FOR SELECT TO authenticated USING (user_id = auth.uid());
  END IF;
END $$;

--    e) INSERT/UPDATE/DELETE properties (upsertProperty)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename='properties' AND policyname='Users can insert properties'
  ) THEN
    CREATE POLICY "Users can insert properties" ON properties
      FOR INSERT TO authenticated WITH CHECK (created_by = auth.uid());
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename='properties' AND policyname='Users can update own properties'
  ) THEN
    CREATE POLICY "Users can update own properties" ON properties
      FOR UPDATE TO authenticated USING (created_by = auth.uid());
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename='properties' AND policyname='Users can delete own properties'
  ) THEN
    CREATE POLICY "Users can delete own properties" ON properties
      FOR DELETE TO authenticated USING (created_by = auth.uid());
  END IF;
END $$;

--    f) INSERT/UPDATE/DELETE offers
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename='offers' AND policyname='Agency members can manage offers'
  ) THEN
    CREATE POLICY "Agency members can manage offers" ON offers
      FOR ALL TO authenticated
      USING (
        agency_id IN (
          SELECT agency_id FROM agency_members WHERE user_id = auth.uid()
        )
      )
      WITH CHECK (
        agency_id IN (
          SELECT agency_id FROM agency_members WHERE user_id = auth.uid()
        )
      );
  END IF;
END $$;

--    g) Storage bucket setup (policies are managed via storage.objects in migration 002)
INSERT INTO storage.buckets (id, name, public) VALUES ('property-photos', 'property-photos', true)
  ON CONFLICT (id) DO NOTHING;

