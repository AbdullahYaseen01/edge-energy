import { ReportActions } from "@/components/reports/report-actions";
import { PageHeader } from "@/components/shared/page-header";
import { getDailyBrief } from "@/lib/data";
import { formatMoney, formatPct, formatShortPlace } from "@/lib/format";
import { parseBasin, parseRange } from "@/lib/query";

export const metadata = { title: "Reports" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const brief = await getDailyBrief({ basin: parseBasin(params.basin), range: parseRange(params.range) });
  return (
    <div className="mx-auto max-w-3xl p-4 lg:p-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <PageHeader eyebrow="System" title="Reports" description="Daily desk brief. The numbers match the Command Center. PDF uses the browser print dialog." />
        <ReportActions brief={brief} />
      </div>
      <article className="print-sheet surface-card space-y-4 p-8">
        <p className="text-xs uppercase tracking-[0.16em] text-muted-foreground">EDGE Energy · Daily brief · {brief.generatedAt.slice(0, 10)}</p>
        <h2 className="text-2xl font-semibold">{brief.headline}</h2>
        {brief.paragraphs.map((paragraph) => <p key={paragraph} className="text-sm leading-6">{paragraph}</p>)}
        <div className="grid grid-cols-2 gap-3">{brief.highlights.map((item) => <div key={item.label} className="rounded-md border p-3"><p className="text-[11px] uppercase text-muted-foreground">{item.label}</p><p className="num text-xl font-semibold">{item.value}</p></div>)}</div>
        <h3 className="text-sm font-semibold">Top open targets</h3>
        <ol className="space-y-2 text-sm">{brief.top.map((item) => <li key={item.id} className="flex justify-between gap-3 border-b py-2"><span>{item.assetId} · {formatShortPlace(item.county, item.countyKind)}</span><span className="num">{formatMoney(item.estimatedValue, true)} · {formatPct(item.irr)}</span></li>)}</ol>
        <div className="rounded-md border p-3 text-sm">
          <p className="font-medium">Alert settings</p>
          <p className="text-muted-foreground">High-score alerts already appear in the bell. A later week will write email and SMS preferences. For this preview, alerts stay inside the desk.</p>
        </div>
      </article>
    </div>
  );
}
