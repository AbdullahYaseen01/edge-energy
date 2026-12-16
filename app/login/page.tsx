import { LoginForm } from "@/components/auth/login-form";

export const metadata = { title: "Sign in" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const next = typeof params.next === "string" && params.next.startsWith("/") ? params.next : "/";
  const error = typeof params.error === "string" ? params.error : undefined;
  return (
    <div className="relative flex min-h-screen items-center justify-center p-4">
      <section className="hero-stage absolute inset-0 rounded-none">
        <img src="/art/basin-dawn.jpg" alt="" />
        <div className="hero-shade" />
      </section>
      <div className="glass-panel relative w-full max-w-sm space-y-5 p-6">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">EDGE Energy</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Sign in to the desk</h1>
          <p className="mt-1 text-sm text-muted-foreground">Use your password, or get a one-time link by email.</p>
        </div>
        <LoginForm next={next} initialError={error} />
      </div>
    </div>
  );
}
