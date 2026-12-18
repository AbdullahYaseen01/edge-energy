import Link from "next/link";
import { PageHeader } from "@/components/shared/page-header";
import { GLOSSARY, PAGE_GUIDE, WORKFLOW } from "@/lib/guide";

export const metadata = { title: "Guide" };

const SECTIONS: { label: string; pages: [string, string][] }[] = [
  { label: "Overview", pages: [["/", "Command Center"]] },
  { label: "Discover", pages: [["/opportunities", "Opportunity Explorer"], ["/map", "Interactive Map"], ["/market", "Market Intelligence"]] },
  { label: "Evaluate", pages: [["/owners", "Owner Research"], ["/valuation", "Valuation Studio"], ["/review", "Review Queue"]] },
  { label: "Execute", pages: [["/pipeline", "Acquisition Pipeline"], ["/outreach", "Outreach Approvals"]] },
  { label: "System", pages: [["/agents", "AI Agents"], ["/sources", "Data Sources"], ["/reports", "Reports"], ["/criteria", "Investment Criteria"], ["/settings", "Settings"]] },
  { label: "Detail pages (opened from lists)", pages: [["/assets", "Asset analysis"], ["/operators", "Operator profile"], ["/tracts", "Tract detail"]] },
];

const LABEL = Object.fromEntries(SECTIONS.flatMap((section) => section.pages));

export default function GuidePage() {
  return (
    <div className="mx-auto max-w-[1200px] space-y-8 p-4 lg:p-6">
      <PageHeader eyebrow="Start here" title="How EDGE works" description="EDGE finds oil and gas mineral and royalty interests worth buying, values them, and helps you contact owners. This page explains every screen and every term." />

      <section aria-labelledby="workflow">
        <h2 id="workflow" className="mb-3 text-lg font-semibold">The workflow in three steps</h2>
        <ol className="grid gap-3 md:grid-cols-3">
          {WORKFLOW.map((item, index) => (
            <li key={item.step} className="surface-card p-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-accent">Step {index + 1}</p>
              <p className="mt-1 text-base font-semibold">{item.step}</p>
              <p className="mt-1 text-sm text-muted-foreground">{item.body}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {item.pages.map((href) => <Link key={href} href={href} className="rounded-full border px-2.5 py-1 text-xs hover:bg-muted">{LABEL[href]}</Link>)}
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="basics" className="surface-card space-y-2 p-4 text-sm">
        <h2 id="basics" className="text-lg font-semibold">Good to know</h2>
        <ul className="list-disc space-y-1.5 pl-5 text-muted-foreground">
          <li><span className="text-foreground">Top bar filters:</span> the basin buttons and the date range apply to every page, so you can focus on one region or period.</li>
          <li><span className="text-foreground">Search (Ctrl K):</span> find any well by API number, an operator, a county, a lease or an owner, and jump straight to it.</li>
          <li><span className="text-foreground">Help button (?):</span> every page has a How to use this page panel under its title and a help button in the top bar.</li>
          <li><span className="text-foreground">Sample tag:</span> figures marked Sample show how the screen works; real Texas Railroad Commission and EIA data replaces them as sources load.</li>
          <li><span className="text-foreground">Confidence badge:</span> High, Medium or Low says how complete and recent the evidence behind a number is. Hover it to see the sources.</li>
          <li><span className="text-foreground">Nothing is sent automatically:</span> AI agents research and draft, but no letter goes to an owner until you approve it in Outreach Approvals.</li>
          <li><span className="text-foreground">Sign in:</span> the desk uses a PIN instead of email accounts.</li>
        </ul>
      </section>

      <section aria-labelledby="pages" className="space-y-6">
        <h2 id="pages" className="text-lg font-semibold">Every page</h2>
        {SECTIONS.map((section) => (
          <div key={section.label}>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{section.label}</p>
            <div className="grid gap-3 md:grid-cols-2">
              {section.pages.map(([href, label]) => {
                const guide = PAGE_GUIDE[href];
                const detail = section.label.startsWith("Detail");
                return (
                  <article key={href} className="surface-card p-4">
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="font-semibold">{detail ? label : <Link href={href} className="hover:underline">{label}</Link>}</h3>
                      {detail ? null : <Link href={href} className="shrink-0 text-xs text-primary hover:underline">Open</Link>}
                    </div>
                    <p className="mt-0.5 text-sm text-muted-foreground">{guide?.summary}</p>
                    <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
                      {guide?.steps.map((step) => <li key={step}>{step}</li>)}
                    </ol>
                  </article>
                );
              })}
            </div>
          </div>
        ))}
      </section>

      <section aria-labelledby="glossary">
        <h2 id="glossary" className="mb-3 text-lg font-semibold">Glossary</h2>
        <dl className="surface-card grid gap-x-6 gap-y-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
          {Object.entries(GLOSSARY).sort(([a], [b]) => a.localeCompare(b)).map(([term, meaning]) => (
            <div key={term} id={`term-${term.replace(/\W+/g, "-").toLowerCase()}`}>
              <dt className="text-sm font-medium">{term}</dt>
              <dd className="text-xs text-muted-foreground">{meaning}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
