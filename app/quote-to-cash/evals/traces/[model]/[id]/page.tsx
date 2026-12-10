import { notFound } from "next/navigation";
import { modelTitle } from "@/components/q2c/evals/evals-view";
import { TraceView } from "@/components/q2c/evals/trace-view";
import { readResults, readTrace } from "@/lib/evals/published";
import { modelSlug } from "@/lib/evals/results";

export async function generateMetadata({
  params,
}: PageProps<"/quote-to-cash/evals/traces/[model]/[id]">) {
  const { id } = await params;
  return { title: `Eval trace ${id}` };
}

export default async function Page({
  params,
}: PageProps<"/quote-to-cash/evals/traces/[model]/[id]">) {
  const { model, id } = await params;
  const t = readTrace(model, id);
  if (!t) notFound();
  const m = readResults()?.models.find((x) => modelSlug(x.id) === model);
  return <TraceView t={t} title={m ? modelTitle(m) : t.model} />;
}
