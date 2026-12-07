import { OutreachQueue } from "@/components/outreach/outreach-queue";
import { getOutreach } from "@/lib/data";

export const metadata = { title: "Outreach Approvals" };

export default async function Page() {
  return <OutreachQueue initial={await getOutreach()} />;
}
