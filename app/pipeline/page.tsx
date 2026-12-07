import { PipelineBoard } from "@/components/pipeline/pipeline-board";
import { getPipeline } from "@/lib/data";

export const metadata = { title: "Acquisition Pipeline" };

export default async function Page() {
  const deals = await getPipeline();
  return <PipelineBoard initial={deals} />;
}
