"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function LoginForm({ next, enabled }: { next: string; enabled: boolean }) {
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!enabled) {
    return <p className="text-sm text-muted-foreground">Sign-in is not configured. Set LOGIN_PIN and the PIN account variables to turn it on.</p>;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const response = await fetch("/auth/pin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin }) });
    setBusy(false);
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      setPin("");
      return setError(body.error ?? "Sign-in failed.");
    }
    router.replace(next);
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="block text-xs text-muted-foreground">
        PIN
        <Input
          type="password"
          inputMode="numeric"
          autoComplete="current-password"
          autoFocus
          maxLength={8}
          required
          value={pin}
          onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))}
          className="num mt-1 text-center text-lg tracking-[0.5em]"
        />
      </label>
      {error ? <p role="alert" className="text-sm text-risk">{error}</p> : null}
      <Button type="submit" className="w-full" disabled={busy || pin.length < 4}>{busy ? "Checking…" : "Unlock"}</Button>
    </form>
  );
}
