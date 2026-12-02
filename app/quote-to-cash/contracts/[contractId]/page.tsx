import { ContractView } from "@/components/q2c/contract/contract-view";

export const metadata = { title: "Contract | Quote-to-Cash" };

export default async function Page({
  params,
  searchParams,
}: PageProps<"/quote-to-cash/contracts/[contractId]">) {
  const { contractId } = await params;
  const { reviewer } = await searchParams;
  return (
    <ContractView
      contractId={contractId}
      reviewerId={
        typeof reviewer === "string" && /^rev_[a-z0-9]{8}$/.test(reviewer) ? reviewer : null
      }
    />
  );
}
