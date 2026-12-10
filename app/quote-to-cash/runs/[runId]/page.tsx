import { RunPage } from "@/components/q2c/runs/run-page";

export const metadata = { title: "Assistant run" };

export default async function Page({ params }: PageProps<"/quote-to-cash/runs/[runId]">) {
  const { runId } = await params;
  return <RunPage runId={runId} />;
}
