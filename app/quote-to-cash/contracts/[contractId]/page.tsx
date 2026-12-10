import { ContractView } from "@/components/q2c/contract/contract-view";
import { isId } from "@/lib/ids";

export const metadata = { title: "Contract" };

export default async function Page({
  params,
  searchParams,
}: PageProps<"/quote-to-cash/contracts/[contractId]">) {
  const { contractId } = await params;
  const { reviewer } = await searchParams;
  return (
    <ContractView contractId={contractId} reviewerId={isId("rev", reviewer) ? reviewer : null} />
  );
}
