import { WorkflowBuilder } from "@/components/q2c/admin/workflow-builder";

export const metadata = { title: "Workflow | Quote-to-Cash" };

export default async function Page({
  params,
}: PageProps<"/quote-to-cash/admin/workflows/[flowId]">) {
  const { flowId } = await params;
  return <WorkflowBuilder flowId={flowId === "new" ? null : flowId} />;
}
