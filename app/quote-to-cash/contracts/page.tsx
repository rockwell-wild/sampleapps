import { ContractsList } from "@/components/q2c/contracts-list";

export const metadata = {
  title: "Contracts",
  description:
    "Contracts generated from orders, from draft through review, approval and signature.",
};

export default function Page() {
  return <ContractsList />;
}
