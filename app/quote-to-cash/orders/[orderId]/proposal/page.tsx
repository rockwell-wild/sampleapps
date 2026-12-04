import { ProposalView } from "@/components/q2c/proposal-view";

export const metadata = { title: "Proposal | Quote-to-Cash" };

export default async function Page({
  params,
}: PageProps<"/quote-to-cash/orders/[orderId]/proposal">) {
  const { orderId } = await params;
  return <ProposalView orderId={orderId} />;
}
