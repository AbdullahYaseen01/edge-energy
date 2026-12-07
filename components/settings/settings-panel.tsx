"use client";

import { useTheme } from "next-themes";
import { useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/page-header";
import { useMounted } from "@/hooks/use-mounted";
import { useUiStore } from "@/store/ui-store";

export function SettingsPanel() {
  const { resolvedTheme, setTheme } = useTheme();
  const density = useUiStore((state) => state.density);
  const setDensity = useUiStore((state) => state.setDensity);
  const mounted = useMounted();
  const [alerts, setAlerts] = useState({ score: true, permits: true, outreach: true });

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 lg:p-6">
      <PageHeader eyebrow="System" title="Settings" description="Appearance and alert preferences for this browser. Sign-in arrives with the real API." />
      <section className="surface-card p-4">
        <h2 className="font-semibold">Profile</h2>
        <p className="mt-1 text-sm">Alex Moreau · Director of Acquisitions</p>
        <p className="text-sm text-muted-foreground">alex.moreau@edge-energy.example</p>
      </section>
      <section className="surface-card space-y-3 p-4">
        <h2 className="font-semibold">Appearance</h2>
        <div className="flex gap-2">
          <button type="button" className={`rounded-md border px-3 py-1.5 text-sm ${mounted && resolvedTheme === "dark" ? "bg-muted" : ""}`} onClick={() => setTheme("dark")}>Dark</button>
          <button type="button" className={`rounded-md border px-3 py-1.5 text-sm ${mounted && resolvedTheme === "light" ? "bg-muted" : ""}`} onClick={() => setTheme("light")}>Light</button>
        </div>
        <div className="flex gap-2">
          <button type="button" className={`rounded-md border px-3 py-1.5 text-sm ${density === "comfortable" ? "bg-muted" : ""}`} onClick={() => setDensity("comfortable")}>Comfortable tables</button>
          <button type="button" className={`rounded-md border px-3 py-1.5 text-sm ${density === "compact" ? "bg-muted" : ""}`} onClick={() => setDensity("compact")}>Compact tables</button>
        </div>
      </section>
      <section className="surface-card space-y-2 p-4">
        <h2 className="font-semibold">Alerts</h2>
        {([["score", "High-score opportunities"], ["permits", "New permits inside 5 miles"], ["outreach", "Outreach waiting more than a day"]] as const).map(([key, label]) => (
          <label key={key} className="flex items-center justify-between text-sm"><span>{label}</span><input type="checkbox" checked={alerts[key]} onChange={(event) => { setAlerts((current) => ({ ...current, [key]: event.target.checked })); toast.success("Preference saved on this desk"); }} /></label>
        ))}
      </section>
      <section className="surface-card p-4 text-sm">
        <h2 className="font-semibold">Shortcuts</h2>
        <p className="mt-2 text-muted-foreground">Ctrl K or Cmd K opens search. The basin and date controls in the top bar follow you across pages.</p>
      </section>
    </div>
  );
}
