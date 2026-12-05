import { AmendmentsList } from "@/components/q2c/amendments/amendments-list";

export const metadata = {
  title: "Amendments",
  description:
    "Changes to signed contracts: added lines, quantity changes and co-termed proration.",
};

export default function Page() {
  return <AmendmentsList />;
}
