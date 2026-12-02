import { ContractView } from "@/components/q2c/contract/contract-view";

export const metadata = { title: "Contract | Quote-to-Cash" };

export default async function Page({ params }: PageProps<"/quote-to-cash/contracts/[contractId]">) {
  const { contractId } = await params;
  return <ContractView contractId={contractId} />;
}
