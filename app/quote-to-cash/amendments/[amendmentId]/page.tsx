import { AmendmentView } from "@/components/q2c/amendments/amendment-view";

export const metadata = { title: "Amendment | Quote-to-Cash" };

export default async function Page({
  params,
}: PageProps<"/quote-to-cash/amendments/[amendmentId]">) {
  const { amendmentId } = await params;
  return <AmendmentView amendmentId={amendmentId} />;
}
