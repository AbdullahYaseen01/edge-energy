import { getCommandCenter } from "@/lib/data";
import { parseBasin, parseRange } from "@/lib/query";
import { CommandCenter } from "@/components/command/command-center";

export const metadata = { title: "Command Center" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const basin = parseBasin(params.basin);
  const range = parseRange(params.range);
  const data = await getCommandCenter({ basin, range });
  return <CommandCenter data={data} />;
}
