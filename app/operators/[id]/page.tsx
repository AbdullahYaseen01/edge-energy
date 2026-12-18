import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shared/page-header";
import { StatusPill } from "@/components/shared/indicators";
import { realDataEnabled } from "@/server/env";
import { getOperator } from "@/server/services/catalog";

export const dynamic = "force-dynamic";

const STATUS_ORDER = ["producing", "permitted", "drilling", "shut_in", "plugged", "unknown"];

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const operator = realDataEnabled() && /^[0-9a-f-]{36}$/i.test(id) ? await getOperator(id) : null;
  return { title: operator ? String(operator.name) : "Operator" };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!realDataEnabled() || !/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const operator = await getOperator(id);
  if (!operator) notFound();
  const total = Object.values(operator.wellsByStatus).reduce((sum, n) => sum + n, 0);
  const statuses = Object.entries(operator.wellsByStatus).sort(([a], [b]) => STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b));
  return (
    <div className="mx-auto max-w-[1440px] space-y-4 p-4 lg:p-6">
      <PageHeader
        eyebrow="Operator"
        title={String(operator.name)}
        description={`${total.toLocaleString("en-US")} wells in scope from Texas Railroad Commission records. Updated ${String(operator.updatedAt).slice(0, 10)}.`}
      />
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-6">
        {statuses.map(([status, n]) => (
          <div key={status} className="surface-card p-3">
            <dt className="text-xs capitalize text-muted-foreground">{status.replace("_", " ")}</dt>
            <dd className="num text-lg font-semibold">{n.toLocaleString("en-US")}</dd>
          </div>
        ))}
        {statuses.length === 0 ? <p className="text-sm text-muted-foreground">No wells are linked to this operator yet.</p> : null}
      </dl>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="surface-card p-4">
          <h2 className="mb-3 text-sm font-semibold">Where they operate</h2>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1">County</th><th>Wells</th><th>Producing</th><th /></tr></thead>
            <tbody>
              {operator.counties.map((county) => (
                <tr key={county.fips} className="border-t">
                  <td className="py-2">{county.name}{county.state ? `, ${county.state}` : ""}</td>
                  <td className="num">{county.wells.toLocaleString("en-US")}</td>
                  <td className="num">{county.producing.toLocaleString("en-US")}</td>
                  <td className="text-right">{county.lng != null && county.lat != null ? <Link className="text-xs text-primary" href={`/map?lng=${county.lng}&lat=${county.lat}&zoom=10`}>Map</Link> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {operator.aliases.length > 1 ? <p className="mt-3 text-xs text-muted-foreground">Also filed as {operator.aliases.map((alias) => alias.alias).filter((alias) => alias !== operator.name).join("; ")}.</p> : null}
        </section>
        <section className="surface-card p-4">
          <h2 className="mb-3 text-sm font-semibold">Recent drilling permits</h2>
          <ul className="space-y-2 text-sm">
            {operator.recentPermits.map((permit) => (
              <li key={permit.id} className="flex items-center justify-between gap-3 border-b pb-2">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{permit.wellName ?? `Permit ${permit.permitNumber}`}</span>
                  <span className="block text-xs text-muted-foreground">{permit.countyName ?? permit.countyFips} · permit {permit.permitNumber}{permit.proposedDepthFt ? ` · ${permit.proposedDepthFt.toLocaleString("en-US")} ft` : ""}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <StatusPill tone="permitted">{permit.approvedDate ?? "pending"}</StatusPill>
                  {permit.lng != null && permit.lat != null ? <Link className="text-xs text-primary" href={`/map?lng=${permit.lng}&lat=${permit.lat}&zoom=13`}>Map</Link> : null}
                </span>
              </li>
            ))}
            {operator.recentPermits.length === 0 ? <li className="text-muted-foreground">No permits in the loaded window.</li> : null}
          </ul>
        </section>
      </div>
    </div>
  );
}
