-- Roles, RLS, updated_at triggers, and the activity materialized view.
-- The ingestion service and the Next.js server connect with the database owner role,
-- which bypasses RLS; the API enforces roles itself. RLS protects every other path
-- (Supabase client SDK, PostgREST, SQL editor users).

CREATE SCHEMA IF NOT EXISTS app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END $$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT table_name FROM information_schema.columns
           WHERE table_schema = 'public' AND column_name = 'updated_at'
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS set_updated_at ON public.%I', t);
    EXECUTE format('CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION app.set_updated_at()', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- auth.uid() exists on Supabase. Define a stand-in elsewhere so local Postgres can run these migrations.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'auth') THEN
    CREATE SCHEMA auth;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'auth' AND p.proname = 'uid') THEN
    EXECUTE 'CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $f$ SELECT NULLIF(current_setting(''request.jwt.claim.sub'', true), '''')::uuid $f$';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.is_member() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM memberships WHERE user_id = auth.uid());
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.has_org_role(target_org uuid, allowed user_role[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM memberships WHERE user_id = auth.uid() AND org_id = target_org AND role = ANY(allowed));
$$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'spatial_ref_sys'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;

  -- Public reference data: any member reads; only the owner role (ingestion) writes.
  FOREACH t IN ARRAY ARRAY['basins','plays','states','counties_parishes','operators','operator_aliases','leases','wells','permits',
                           'completions','production_monthly','commodity_prices','source_records','ingestion_runs',
                           'ingestion_cursors','entity_match_reviews']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS member_read ON public.%I', t);
    EXECUTE format('CREATE POLICY member_read ON public.%I FOR SELECT TO authenticated USING (app.is_member())', t);
  END LOOP;

  -- Org-scoped business data: every role reads its org; admins write. Analysts gain comment rights in Week 3.
  FOREACH t IN ARRAY ARRAY['owners','ownership_interests','documents','document_extractions','opportunities','opportunity_scores',
                           'valuations','pipeline_deals','outreach_drafts','contacts','contact_verifications']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS org_read ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS org_admin_write ON public.%I', t);
    EXECUTE format('CREATE POLICY org_read ON public.%I FOR SELECT TO authenticated USING (app.has_org_role(org_id, ARRAY[''admin'',''analyst'',''viewer'']::user_role[]))', t);
    EXECUTE format('CREATE POLICY org_admin_write ON public.%I FOR ALL TO authenticated USING (app.has_org_role(org_id, ARRAY[''admin'']::user_role[])) WITH CHECK (app.has_org_role(org_id, ARRAY[''admin'']::user_role[]))', t);
  END LOOP;
END $$;
--> statement-breakpoint
DROP POLICY IF EXISTS own_membership ON public.memberships;
--> statement-breakpoint
CREATE POLICY own_membership ON public.memberships FOR SELECT TO authenticated USING (user_id = auth.uid());
--> statement-breakpoint
DROP POLICY IF EXISTS member_org ON public.orgs;
--> statement-breakpoint
CREATE POLICY member_org ON public.orgs FOR SELECT TO authenticated USING (app.has_org_role(id, ARRAY['admin','analyst','viewer']::user_role[]));
--> statement-breakpoint
CREATE MATERIALIZED VIEW IF NOT EXISTS public.county_activity_weekly AS
SELECT
  p.county_fips,
  COALESCE(p.basin_slug, 'unknown') AS basin_slug,
  date_trunc('week', p.approved_date)::date AS week,
  count(*)::int AS permits,
  count(DISTINCT p.operator_id)::int AS active_operators
FROM public.permits p
WHERE p.approved_date IS NOT NULL AND p.county_fips IS NOT NULL
GROUP BY 1, 2, 3;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS county_activity_weekly_uq ON public.county_activity_weekly (county_fips, basin_slug, week);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS county_activity_weekly_week_idx ON public.county_activity_weekly (week);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.refresh_activity_aggregates() RETURNS void LANGUAGE sql AS $$
  REFRESH MATERIALIZED VIEW CONCURRENTLY public.county_activity_weekly;
$$;
--> statement-breakpoint
-- Viewport and vector-tile helper: wells as MVT for a z/x/y tile.
CREATE OR REPLACE FUNCTION app.wells_mvt(z int, x int, y int) RETURNS bytea LANGUAGE sql STABLE PARALLEL SAFE AS $$
  WITH bounds AS (SELECT ST_TileEnvelope(z, x, y) AS geom),
  rows AS (
    SELECT w.api10, w.status::text AS status, w.basin_slug,
           ST_AsMVTGeom(ST_Transform(w.surface, 3857), bounds.geom, 4096, 64, true) AS geom
    FROM public.wells w, bounds
    WHERE w.surface IS NOT NULL AND w.surface && ST_Transform(bounds.geom, 4326)
  )
  SELECT ST_AsMVT(rows, 'wells', 4096, 'geom') FROM rows;
$$;
--> statement-breakpoint
INSERT INTO public.states (code, fips, name) VALUES ('TX', '48', 'Texas'), ('LA', '22', 'Louisiana')
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO public.orgs (id, name) VALUES ('00000000-0000-0000-0000-000000000001', 'EDGE Energy')
ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint
-- New Supabase users join the default org as viewers; the first user becomes admin.
CREATE OR REPLACE FUNCTION app.handle_new_user() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO memberships (org_id, user_id, role)
  VALUES ('00000000-0000-0000-0000-000000000001', NEW.id,
          CASE WHEN EXISTS (SELECT 1 FROM memberships) THEN 'viewer'::user_role ELSE 'admin'::user_role END)
  ON CONFLICT (org_id, user_id) DO NOTHING;
  RETURN NEW;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'users') THEN
    DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
    CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION app.handle_new_user();
  END IF;
END $$;
