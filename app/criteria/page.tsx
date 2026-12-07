import { CriteriaStudio } from "@/components/criteria/criteria-studio";
import { getDefaultCriteria, getOpportunities } from "@/lib/data";

export const metadata = { title: "Investment Criteria" };

export default async function Page() {
  const [opportunities, initial] = await Promise.all([getOpportunities({ hideClosed: true }), getDefaultCriteria()]);
  return <CriteriaStudio opportunities={opportunities} initial={initial} />;
}
