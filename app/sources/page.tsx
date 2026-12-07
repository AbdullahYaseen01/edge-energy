import { PageHeader } from "@/components/shared/page-header";
import { StatusPill } from "@/components/shared/indicators";
import { getDataSources } from "@/lib/data";
import { formatRelativeTime } from "@/lib/format";

export const metadata = { title: "Data Sources" };

export default async function Page() {
  const sources = await getDataSources();
  return (
    <div className="mx-auto max-w-[1200px] p-4 lg:p-6">
      <PageHeader eyebrow="System" title="Data sources" description="Connector health for the regulatory, courthouse, and commercial feeds. Northstar and Prairie Title Plant are fictional stand-ins." />
      <div className="surface-card overflow-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground"><tr><th className="p-3">Source</th><th>Status</th><th>Last sync</th><th>Records</th><th>Freshness</th><th>Errors</th><th>Note</th></tr></thead>
          <tbody>
            {sources.map((source) => (
              <tr key={source.id} className="border-t align-top">
                <td className="p-3"><p className="font-medium">{source.name}</p><p className="text-xs text-muted-foreground">{source.coverage}</p></td>
                <td><StatusPill tone={source.status === "healthy" ? "positive" : source.status === "delayed" ? "pending" : "risk"}>{source.status}</StatusPill></td>
                <td>{formatRelativeTime(source.lastSync)}</td>
                <td className="num">{source.recordCount.toLocaleString("en-US")}</td>
                <td className="num">{source.freshnessHours}h</td>
                <td className="num">{source.errorCount}</td>
                <td className="max-w-xs text-muted-foreground">{source.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
