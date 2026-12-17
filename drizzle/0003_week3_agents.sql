CREATE TYPE "public"."document_stage" AS ENUM('queued', 'ocr', 'classified', 'extracted', 'resolved', 'done', 'needs_review', 'failed', 'duplicate');--> statement-breakpoint
CREATE TYPE "public"."fact_status" AS ENUM('auto_accepted', 'needs_review', 'human_verified', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('queued', 'running', 'done', 'failed', 'dead');--> statement-breakpoint
CREATE TABLE "agent_controls" (
	"agent" text PRIMARY KEY NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"run_requested_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"task" text NOT NULL,
	"document_id" uuid,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "job_status" DEFAULT 'queued' NOT NULL,
	"priority" integer DEFAULT 5 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 3 NOT NULL,
	"run_after" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"agent" text NOT NULL,
	"document_id" uuid,
	"status" "run_status" DEFAULT 'running' NOT NULL,
	"model" text,
	"prompt_version" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"duration_ms" integer,
	"tokens_in" integer DEFAULT 0 NOT NULL,
	"tokens_out" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(12, 6) DEFAULT 0 NOT NULL,
	"error" text,
	"output" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conveyances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"tract_id" uuid,
	"kind" text NOT NULL,
	"interest_type" "interest_type" NOT NULL,
	"fraction_text" text,
	"fraction" text,
	"of_whole" boolean DEFAULT true NOT NULL,
	"term" text,
	"royalty_kind" text,
	"grantors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"grantees" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"effective_date" date,
	"recorded_date" date,
	"reservations" text,
	"confidence" double precision,
	"verification_status" "verification_status" DEFAULT 'unverified' NOT NULL,
	"fact_status" "fact_status" DEFAULT 'needs_review' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"page_number" integer NOT NULL,
	"text" text,
	"words" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"width" double precision,
	"height" double precision,
	"ocr_engine" text NOT NULL,
	"ocr_confidence" double precision,
	"image_path" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "llm_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"agent_run_id" uuid,
	"agent" text NOT NULL,
	"document_id" uuid,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"tokens_in" integer NOT NULL,
	"tokens_out" integer NOT NULL,
	"cost_usd" numeric(12, 6) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "owner_aliases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"alias" text NOT NULL,
	"normalized_alias" text NOT NULL,
	"document_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "owner_matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"candidate_name" text NOT NULL,
	"owner_id" uuid,
	"matched_owner_id" uuid,
	"score" double precision NOT NULL,
	"method" text NOT NULL,
	"explanation" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"document_id" uuid,
	"decision" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "probate_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"decedent_owner_id" uuid,
	"decedent_name" text NOT NULL,
	"date_of_death" date,
	"state_code" text,
	"county_fips" text,
	"case_number" text,
	"kind" text NOT NULL,
	"document_id" uuid,
	"heirs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"confidence" double precision,
	"verification_status" "verification_status" DEFAULT 'unverified' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "review_queue" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"item_type" text NOT NULL,
	"item_id" uuid,
	"document_id" uuid,
	"reason" text NOT NULL,
	"priority" integer DEFAULT 5 NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"assigned_to" uuid,
	"decision" text,
	"decision_payload" jsonb,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "seller_signals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"type" text NOT NULL,
	"strength" double precision NOT NULL,
	"evidence" text NOT NULL,
	"source_links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"state_code" text NOT NULL,
	"county_fips" text,
	"tract_key" text NOT NULL,
	"legal_description" text NOT NULL,
	"gross_acres" double precision,
	"geometry" geometry(MultiPolygon, 4326),
	"geometry_method" text,
	"lease_id" uuid,
	"confidence" double precision,
	"verification_status" "verification_status" DEFAULT 'unverified' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "document_extractions" ADD COLUMN "bbox" jsonb;--> statement-breakpoint
ALTER TABLE "document_extractions" ADD COLUMN "text_span" text;--> statement-breakpoint
ALTER TABLE "document_extractions" ADD COLUMN "agent_run_id" uuid;--> statement-breakpoint
ALTER TABLE "document_extractions" ADD COLUMN "agent" text;--> statement-breakpoint
ALTER TABLE "document_extractions" ADD COLUMN "prompt_version" text;--> statement-breakpoint
ALTER TABLE "document_extractions" ADD COLUMN "status" "fact_status" DEFAULT 'needs_review' NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "sha256" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "mime_type" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "byte_size" integer;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "source_kind" text DEFAULT 'upload' NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "source_ref" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "parent_document_id" uuid;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "page_start" integer;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "stage" "document_stage" DEFAULT 'queued' NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "classification_confidence" double precision;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "state_code" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "county_fips" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "instrument_number" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "volume" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "book_page" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "owners" ADD COLUMN "is_deceased" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "owners" ADD COLUMN "date_of_death" date;--> statement-breakpoint
ALTER TABLE "owners" ADD COLUMN "mailing_address" text;--> statement-breakpoint
ALTER TABLE "owners" ADD COLUMN "mailing_state" text;--> statement-breakpoint
ALTER TABLE "owners" ADD COLUMN "address_document_id" uuid;--> statement-breakpoint
ALTER TABLE "owners" ADD COLUMN "total_nra" double precision;--> statement-breakpoint
ALTER TABLE "ownership_interests" ADD COLUMN "tract_id" uuid;--> statement-breakpoint
ALTER TABLE "ownership_interests" ADD COLUMN "fraction" text;--> statement-breakpoint
ALTER TABLE "ownership_interests" ADD COLUMN "nri" numeric(12, 10);--> statement-breakpoint
ALTER TABLE "ownership_interests" ADD COLUMN "status" text DEFAULT 'current' NOT NULL;--> statement-breakpoint
ALTER TABLE "ownership_interests" ADD COLUMN "inherited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ownership_interests" ADD COLUMN "held_by_decedent" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ownership_interests" ADD COLUMN "chain" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_jobs" ADD CONSTRAINT "agent_jobs_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conveyances" ADD CONSTRAINT "conveyances_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conveyances" ADD CONSTRAINT "conveyances_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conveyances" ADD CONSTRAINT "conveyances_tract_id_tracts_id_fk" FOREIGN KEY ("tract_id") REFERENCES "public"."tracts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_pages" ADD CONSTRAINT "document_pages_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_pages" ADD CONSTRAINT "document_pages_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "llm_usage" ADD CONSTRAINT "llm_usage_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owner_aliases" ADD CONSTRAINT "owner_aliases_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owner_aliases" ADD CONSTRAINT "owner_aliases_owner_id_owners_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."owners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owner_matches" ADD CONSTRAINT "owner_matches_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owner_matches" ADD CONSTRAINT "owner_matches_owner_id_owners_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."owners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owner_matches" ADD CONSTRAINT "owner_matches_matched_owner_id_owners_id_fk" FOREIGN KEY ("matched_owner_id") REFERENCES "public"."owners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "probate_cases" ADD CONSTRAINT "probate_cases_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "probate_cases" ADD CONSTRAINT "probate_cases_decedent_owner_id_owners_id_fk" FOREIGN KEY ("decedent_owner_id") REFERENCES "public"."owners"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_queue" ADD CONSTRAINT "review_queue_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seller_signals" ADD CONSTRAINT "seller_signals_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seller_signals" ADD CONSTRAINT "seller_signals_owner_id_owners_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."owners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracts" ADD CONSTRAINT "tracts_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracts" ADD CONSTRAINT "tracts_lease_id_leases_id_fk" FOREIGN KEY ("lease_id") REFERENCES "public"."leases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_jobs_ready_idx" ON "agent_jobs" USING btree ("status","priority","run_after");--> statement-breakpoint
CREATE INDEX "agent_runs_agent_started_idx" ON "agent_runs" USING btree ("agent","started_at");--> statement-breakpoint
CREATE INDEX "agent_runs_document_idx" ON "agent_runs" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "conveyances_tract_idx" ON "conveyances" USING btree ("tract_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_pages_doc_page_uq" ON "document_pages" USING btree ("document_id","page_number");--> statement-breakpoint
CREATE INDEX "llm_usage_created_idx" ON "llm_usage" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "owner_aliases_org_norm_uq" ON "owner_aliases" USING btree ("org_id","owner_id","normalized_alias");--> statement-breakpoint
CREATE INDEX "owner_aliases_norm_idx" ON "owner_aliases" USING btree ("normalized_alias");--> statement-breakpoint
CREATE INDEX "review_queue_open_idx" ON "review_queue" USING btree ("org_id","decision","priority");--> statement-breakpoint
CREATE UNIQUE INDEX "seller_signals_owner_type_uq" ON "seller_signals" USING btree ("owner_id","type");--> statement-breakpoint
CREATE UNIQUE INDEX "tracts_org_key_uq" ON "tracts" USING btree ("org_id","tract_key");--> statement-breakpoint
ALTER TABLE "document_extractions" ADD CONSTRAINT "document_extractions_agent_run_id_agent_runs_id_fk" FOREIGN KEY ("agent_run_id") REFERENCES "public"."agent_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_extractions_doc_idx" ON "document_extractions" USING btree ("document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "documents_org_sha_uq" ON "documents" USING btree ("org_id","sha256");--> statement-breakpoint
CREATE INDEX "documents_stage_idx" ON "documents" USING btree ("stage");--> statement-breakpoint
-- Week 3 RLS. Pipeline tables: every org role reads, admins write; analysts also decide review items.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['document_pages','agent_runs','tracts','conveyances','owner_matches','review_queue','llm_usage','agent_jobs',
                           'owner_aliases','probate_cases','seller_signals']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_read ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS org_admin_write ON public.%I', t);
    EXECUTE format('CREATE POLICY org_admin_write ON public.%I FOR ALL TO authenticated USING (app.has_org_role(org_id, ARRAY[''admin'']::user_role[])) WITH CHECK (app.has_org_role(org_id, ARRAY[''admin'']::user_role[]))', t);
    EXECUTE format('CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION app.set_updated_at()', t);
  END LOOP;

  -- Non-personal pipeline data: all roles read.
  FOREACH t IN ARRAY ARRAY['document_pages','agent_runs','tracts','conveyances','llm_usage','agent_jobs']
  LOOP
    EXECUTE format('CREATE POLICY org_read ON public.%I FOR SELECT TO authenticated USING (app.has_org_role(org_id, ARRAY[''admin'',''analyst'',''viewer'']::user_role[]))', t);
  END LOOP;

  -- Owner personal data: viewers cannot see it.
  FOREACH t IN ARRAY ARRAY['owners','owner_aliases','owner_matches','probate_cases','seller_signals','contacts','review_queue']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS org_read ON public.%I', t);
    EXECUTE format('CREATE POLICY org_read ON public.%I FOR SELECT TO authenticated USING (app.has_org_role(org_id, ARRAY[''admin'',''analyst'']::user_role[]))', t);
  END LOOP;
END $$;
--> statement-breakpoint
DROP POLICY IF EXISTS analyst_decide ON public.review_queue;
--> statement-breakpoint
CREATE POLICY analyst_decide ON public.review_queue FOR UPDATE TO authenticated
  USING (app.has_org_role(org_id, ARRAY['admin','analyst']::user_role[])) WITH CHECK (app.has_org_role(org_id, ARRAY['admin','analyst']::user_role[]));
--> statement-breakpoint
ALTER TABLE public.agent_controls ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY member_read ON public.agent_controls FOR SELECT TO authenticated USING (app.is_member());
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.agent_controls FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
-- Who opened owner details, for the PII access log.
CREATE TABLE IF NOT EXISTS public.pii_access_log (
  id bigserial PRIMARY KEY,
  user_id uuid,
  owner_id uuid,
  action text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE public.pii_access_log ENABLE ROW LEVEL SECURITY;
