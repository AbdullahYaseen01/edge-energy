CREATE TABLE "unclaimed_property" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"source" text NOT NULL,
	"state_code" text NOT NULL,
	"owner_name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"property_type" text,
	"holder_name" text,
	"amount_band" text,
	"last_known_city" text,
	"external_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "unclaimed_property" ADD CONSTRAINT "unclaimed_property_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "unclaimed_property_source_ext_uq" ON "unclaimed_property" USING btree ("source","external_id");--> statement-breakpoint
CREATE INDEX "unclaimed_property_norm_idx" ON "unclaimed_property" USING btree ("normalized_name");--> statement-breakpoint
ALTER TABLE public.unclaimed_property ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org_read ON public.unclaimed_property FOR SELECT TO authenticated USING (app.has_org_role(org_id, ARRAY['admin','analyst']::user_role[]));
--> statement-breakpoint
CREATE POLICY org_admin_write ON public.unclaimed_property FOR ALL TO authenticated USING (app.has_org_role(org_id, ARRAY['admin']::user_role[])) WITH CHECK (app.has_org_role(org_id, ARRAY['admin']::user_role[]));
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.unclaimed_property FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
