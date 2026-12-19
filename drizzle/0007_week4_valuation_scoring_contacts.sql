-- Week 4: valuation engine, opportunity scoring and contact verification.
-- Reference tables (price decks, tax rules, deductions, forecasts, type curves) hold public-data assumptions and are
-- readable by every member. Org tables follow the Week 3 pattern: admins write, roles read, owner PII is analyst-only.

CREATE TABLE IF NOT EXISTS public.price_decks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('flat', 'escalating', 'eia_steo', 'strip')),
  version integer NOT NULL,
  effective_date date NOT NULL,
  oil jsonb NOT NULL,
  gas jsonb NOT NULL,
  source_url text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name, version)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.tax_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_code text NOT NULL,
  tax_type text NOT NULL,
  product text NOT NULL CHECK (product IN ('oil', 'gas', 'all')),
  rate numeric NOT NULL,
  basis text NOT NULL,
  effective_from date NOT NULL,
  effective_to date,
  source_url text NOT NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (state_code, tax_type, product, effective_from)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.deduction_assumptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_kind text NOT NULL CHECK (scope_kind IN ('default', 'basin', 'county', 'operator')),
  scope_key text NOT NULL,
  oil_per_bbl numeric NOT NULL DEFAULT 0,
  gas_per_mcf numeric NOT NULL DEFAULT 0,
  gas_pct numeric NOT NULL DEFAULT 0,
  cost_free boolean NOT NULL DEFAULT false,
  effective_from date NOT NULL,
  source text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scope_kind, scope_key, effective_from)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.engine_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  engine_version text NOT NULL,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'success', 'failed')),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  stats jsonb NOT NULL DEFAULT '{}'::jsonb,
  error text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.forecasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL,
  entity_key text NOT NULL,
  lease_id uuid REFERENCES public.leases (id) ON DELETE CASCADE,
  product text NOT NULL CHECK (product IN ('oil', 'gas')),
  model text NOT NULL,
  qi double precision NOT NULL,
  di double precision NOT NULL,
  b double precision NOT NULL,
  dmin double precision NOT NULL,
  blend_weight double precision NOT NULL,
  r2 double precision,
  mape double precision,
  n_months integer NOT NULL,
  type_curve_key text,
  engine_version text NOT NULL,
  run_id uuid REFERENCES public.engine_runs (id) ON DELETE SET NULL,
  fitted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (entity_type, entity_key, product)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.type_curves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  curve_key text NOT NULL,
  basin_slug text NOT NULL,
  county_fips text,
  formation text,
  product text NOT NULL CHECK (product IN ('oil', 'gas')),
  percentile text NOT NULL CHECK (percentile IN ('P10', 'P50', 'P90')),
  qi double precision NOT NULL,
  di double precision NOT NULL,
  b double precision NOT NULL,
  sample_size integer NOT NULL,
  normalization text NOT NULL,
  engine_version text NOT NULL,
  built_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (curve_key, product, percentile)
);
--> statement-breakpoint
ALTER TABLE public.opportunities
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'lease_reference',
  ADD COLUMN IF NOT EXISTS lease_id uuid REFERENCES public.leases (id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS operator_id uuid REFERENCES public.operators (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES public.owners (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS interest_id uuid REFERENCES public.ownership_interests (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS nri double precision,
  ADD COLUMN IF NOT EXISTS nra double precision,
  ADD COLUMN IF NOT EXISTS unit_acres double precision,
  ADD COLUMN IF NOT EXISTS producing boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS well_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS first_seen_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS last_evidence_at date,
  ADD COLUMN IF NOT EXISTS evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS latest_valuation_id uuid,
  ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS opportunities_org_asset_uq ON public.opportunities (org_id, asset_ref);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS opportunities_lease_idx ON public.opportunities (lease_id);
--> statement-breakpoint
ALTER TABLE public.valuations
  ADD COLUMN IF NOT EXISTS run_id uuid REFERENCES public.engine_runs (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS model_version text,
  ADD COLUMN IF NOT EXISTS price_deck_id uuid REFERENCES public.price_decks (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS inputs_hash text,
  ADD COLUMN IF NOT EXISTS outputs jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS pdp_pv10 double precision,
  ADD COLUMN IF NOT EXISTS undeveloped_pv10 double precision,
  ADD COLUMN IF NOT EXISTS offer_low double precision,
  ADD COLUMN IF NOT EXISTS offer_high double precision,
  ADD COLUMN IF NOT EXISTS walk_away double precision,
  ADD COLUMN IF NOT EXISTS moic double precision,
  ADD COLUMN IF NOT EXISTS current_monthly_income double precision,
  ADD COLUMN IF NOT EXISTS ltm_income double precision,
  ADD COLUMN IF NOT EXISTS summary text,
  ADD COLUMN IF NOT EXISTS summary_citations jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS valuations_opportunity_idx ON public.valuations (opportunity_id, created_at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.valuation_cashflows (
  valuation_id uuid PRIMARY KEY REFERENCES public.valuations (id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.orgs (id) ON DELETE CASCADE,
  start_month date NOT NULL,
  oil_bbl real[] NOT NULL,
  gas_mcf real[] NOT NULL,
  gross_revenue real[] NOT NULL,
  taxes real[] NOT NULL,
  deductions real[] NOT NULL,
  net_cash real[] NOT NULL,
  pdp_net_cash real[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.sensitivity_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.orgs (id) ON DELETE CASCADE,
  valuation_id uuid NOT NULL REFERENCES public.valuations (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('price_discount', 'decline', 'monte_carlo')),
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (valuation_id, kind)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.valuation_scenarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.orgs (id) ON DELETE CASCADE,
  opportunity_id uuid NOT NULL REFERENCES public.opportunities (id) ON DELETE CASCADE,
  name text NOT NULL,
  inputs jsonb NOT NULL,
  outputs jsonb NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (opportunity_id, name)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.investment_criteria (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.orgs (id) ON DELETE CASCADE,
  version integer NOT NULL,
  criteria jsonb NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, version)
);
--> statement-breakpoint
ALTER TABLE public.opportunity_scores
  ADD COLUMN IF NOT EXISTS criteria_version integer,
  ADD COLUMN IF NOT EXISTS components jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS explanations jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS status text,
  ADD COLUMN IF NOT EXISTS status_reason text,
  ADD COLUMN IF NOT EXISTS rank integer;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS opportunity_scores_opp_uq ON public.opportunity_scores (opportunity_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.opportunity_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.orgs (id) ON DELETE CASCADE,
  opportunity_id uuid NOT NULL REFERENCES public.opportunities (id) ON DELETE CASCADE,
  status text NOT NULL,
  reason text,
  criteria_version integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS opportunity_status_history_opp_idx ON public.opportunity_status_history (opportunity_id, created_at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.scoring_training_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.orgs (id) ON DELETE CASCADE,
  opportunity_id uuid REFERENCES public.opportunities (id) ON DELETE SET NULL,
  event text NOT NULL,
  features jsonb NOT NULL,
  score double precision,
  outcome text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS normalized_value text,
  ADD COLUMN IF NOT EXISTS source text,
  ADD COLUMN IF NOT EXISTS source_ref text,
  ADD COLUMN IF NOT EXISTS obtained_at timestamptz,
  ADD COLUMN IF NOT EXISTS permissible_use text,
  ADD COLUMN IF NOT EXISTS line_type text,
  ADD COLUMN IF NOT EXISTS dnc_checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS dnc_status text,
  ADD COLUMN IF NOT EXISTS opted_out boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS consent_status text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS for_heir_of uuid REFERENCES public.owners (id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS contacts_owner_kind_value_uq ON public.contacts (org_id, owner_id, kind, normalized_value);
--> statement-breakpoint
ALTER TABLE public.contact_verifications
  ADD COLUMN IF NOT EXISTS provider text,
  ADD COLUMN IF NOT EXISTS evidence jsonb NOT NULL DEFAULT '{}'::jsonb;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.contact_provider_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.orgs (id) ON DELETE CASCADE,
  provider text NOT NULL,
  operation text NOT NULL,
  owner_id uuid REFERENCES public.owners (id) ON DELETE SET NULL,
  cost_usd numeric NOT NULL DEFAULT 0,
  request_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS contact_provider_usage_day_idx ON public.contact_provider_usage (org_id, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.dnc_list (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.orgs (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('owner', 'phone', 'email', 'address')),
  value_normalized text NOT NULL,
  reason text,
  source text NOT NULL CHECK (source IN ('internal', 'opt_out', 'national_dnc', 'legal')),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, kind, value_normalized)
);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  -- Public-data assumptions: every member reads, only the service role writes.
  FOREACH t IN ARRAY ARRAY['price_decks','tax_rules','deduction_assumptions','engine_runs','forecasts','type_curves']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS member_read ON public.%I', t);
    EXECUTE format('CREATE POLICY member_read ON public.%I FOR SELECT TO authenticated USING (app.is_member())', t);
  END LOOP;

  FOREACH t IN ARRAY ARRAY['valuation_cashflows','sensitivity_results','valuation_scenarios','investment_criteria','opportunity_status_history',
                           'scoring_training_events','contact_provider_usage','dnc_list']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_read ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS org_admin_write ON public.%I', t);
    EXECUTE format('CREATE POLICY org_admin_write ON public.%I FOR ALL TO authenticated USING (app.has_org_role(org_id, ARRAY[''admin'']::user_role[])) WITH CHECK (app.has_org_role(org_id, ARRAY[''admin'']::user_role[]))', t);
    EXECUTE format('DROP TRIGGER IF EXISTS set_updated_at ON public.%I', t);
    EXECUTE format('CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION app.set_updated_at()', t);
  END LOOP;

  FOREACH t IN ARRAY ARRAY['valuation_cashflows','sensitivity_results','valuation_scenarios','investment_criteria','opportunity_status_history','scoring_training_events']
  LOOP
    EXECUTE format('CREATE POLICY org_read ON public.%I FOR SELECT TO authenticated USING (app.has_org_role(org_id, ARRAY[''admin'',''analyst'',''viewer'']::user_role[]))', t);
  END LOOP;

  -- Contact spend and do-not-contact entries name owners: analysts and admins only, like contacts.
  FOREACH t IN ARRAY ARRAY['contact_provider_usage','dnc_list']
  LOOP
    EXECUTE format('CREATE POLICY org_read ON public.%I FOR SELECT TO authenticated USING (app.has_org_role(org_id, ARRAY[''admin'',''analyst'']::user_role[]))', t);
  END LOOP;
END $$;
