"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

export function LoginForm({ next, initialError }: { next: string; initialError?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(initialError ?? null);
  const supabase = createSupabaseBrowserClient();

  if (!supabase) {
    return <p className="text-sm text-muted-foreground">Sign-in is not configured. Set the Supabase URL and anon key to turn on authentication.</p>;
  }

  async function withPassword(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const { error: failure } = await supabase!.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (failure) return setError(failure.message);
    router.replace(next);
    router.refresh();
  }

  async function withLink() {
    if (!email) return setError("Enter your email first.");
    setBusy(true);
    setError(null);
    const redirect = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;
    const { error: failure } = await supabase!.auth.signInWithOtp({ email, options: { emailRedirectTo: redirect, shouldCreateUser: false } });
    setBusy(false);
    if (failure) return setError(failure.message);
    setMessage(`We sent a sign-in link to ${email}.`);
  }

  return (
    <form onSubmit={withPassword} className="space-y-3">
      <label className="block text-xs text-muted-foreground">Email<Input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1" /></label>
      <label className="block text-xs text-muted-foreground">Password<Input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1" /></label>
      {error ? <p role="alert" className="text-sm text-risk">{error}</p> : null}
      {message ? <p className="text-sm text-positive">{message}</p> : null}
      <Button type="submit" className="w-full" disabled={busy || !password}>Sign in</Button>
      <Button type="button" variant="outline" className="w-full" disabled={busy} onClick={withLink}>Email me a magic link</Button>
    </form>
  );
}
