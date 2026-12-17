import { ReviewDesk } from "@/components/review/review-desk";
import { getSession, roleAllows } from "@/server/auth";
import { realDataEnabled } from "@/server/env";
import { listDocuments, listReviews } from "@/server/services/agents";

export const metadata = { title: "Review Queue" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const session = await getSession();
  const live = realDataEnabled();
  const allowed = Boolean(session && roleAllows(session.role, "analyst"));
  const [reviews, documents] = live && allowed ? await Promise.all([listReviews(), listDocuments(50)]) : [[], []];
  return <ReviewDesk reviews={reviews} documents={documents} live={live} allowed={allowed} />;
}
