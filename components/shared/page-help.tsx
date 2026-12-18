"use client";

import { BookOpen, CircleHelp } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { GLOSSARY, guideFor } from "@/lib/guide";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

function HelpBody({ steps, terms }: { steps: string[]; terms: string[] }) {
  return (
    <div className="space-y-4 text-sm">
      <ol className="list-decimal space-y-1.5 pl-5">
        {steps.map((step) => <li key={step}>{step}</li>)}
      </ol>
      {terms.length > 0 ? (
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Terms on this page</p>
          <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
            {terms.filter((term) => GLOSSARY[term]).map((term) => (
              <div key={term}>
                <dt className="font-medium">{term}</dt>
                <dd className="text-xs text-muted-foreground">{GLOSSARY[term]}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
      <Link href="/guide" className="inline-flex items-center gap-1 text-xs text-primary hover:underline"><BookOpen className="h-3.5 w-3.5" />Full guide and glossary</Link>
    </div>
  );
}

/** Collapsible "How to use this page" under a page title. Closed by default so it never crowds the page. */
export function PageHelp() {
  const guide = guideFor(usePathname());
  if (!guide || guide.steps.length === 0) return null;
  return (
    <details className="group mt-3 max-w-3xl rounded-lg border bg-card/60 px-3 py-2 open:pb-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-medium text-muted-foreground hover:text-foreground">
        <CircleHelp className="h-3.5 w-3.5 text-accent" />
        How to use this page
        <span className="text-muted-foreground/70 group-open:hidden">· {guide.summary}</span>
      </summary>
      <div className="mt-3"><HelpBody steps={guide.steps} terms={guide.terms} /></div>
    </details>
  );
}

/** Top-bar help button: works on every page, including the full-screen map. */
export function HelpButton() {
  const guide = guideFor(usePathname());
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="icon" aria-label="Help for this page" title="Help for this page"><CircleHelp className="h-4 w-4" /></Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>How to use this page</DialogTitle>
          <DialogDescription>{guide?.summary ?? "Open the guide for an overview of every page."}</DialogDescription>
        </DialogHeader>
        {guide ? <HelpBody steps={guide.steps} terms={guide.terms} /> : <Link href="/guide" className="text-sm text-primary">Open the guide</Link>}
      </DialogContent>
    </Dialog>
  );
}
