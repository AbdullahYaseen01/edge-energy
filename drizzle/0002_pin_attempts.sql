CREATE TABLE "pin_attempts" (
	"ip" text PRIMARY KEY NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pin_attempts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.pin_attempts FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
--> statement-breakpoint
-- Sign-in is PIN-only now; accounts that register through the public API must not join the org.
DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'users') THEN DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users; END IF; END $$;
