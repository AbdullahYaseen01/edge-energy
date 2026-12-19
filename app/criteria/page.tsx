import { CriteriaStudio } from "@/components/criteria/criteria-studio";
import { EngineCriteriaStudio } from "@/components/criteria/engine-criteria";
import { getDefaultCriteria, getEngineCriteria, getOpportunities } from "@/lib/data";

export const metadata = { title: "Investment Criteria" };

export default async function Page() {
  const engine = await getEngineCriteria();
  if (engine) return <EngineCriteriaStudio initial={engine.criteria} version={engine.version} canSave={engine.canSave} />;
  const [opportunities, initial] = await Promise.all([getOpportunities({ hideClosed: true }), getDefaultCriteria()]);
  return <CriteriaStudio opportunities={opportunities} initial={initial} />;
}
