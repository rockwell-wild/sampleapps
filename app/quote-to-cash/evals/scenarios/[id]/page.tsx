import { notFound } from "next/navigation";
import { ScenarioDetail } from "@/components/q2c/evals/scenario-detail";
import { loadScenarios } from "@/lib/evals/load";
import { readResults } from "@/lib/evals/published";
import { renderEmail, truthFor } from "@/lib/evals/truth";

export async function generateMetadata({
  params,
}: PageProps<"/quote-to-cash/evals/scenarios/[id]">) {
  const { id } = await params;
  return { title: `Eval scenario ${id}` };
}

export default async function Page({ params }: PageProps<"/quote-to-cash/evals/scenarios/[id]">) {
  const { id } = await params;
  // Public scenarios only: the held-out folder is never read here.
  const s = loadScenarios().find((x) => x.id === id);
  if (!s) notFound();
  const truth = truthFor(s);
  return (
    <ScenarioDetail s={s} email={renderEmail(s, truth)} truth={truth} results={readResults()} />
  );
}
