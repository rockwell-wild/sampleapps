import { ObligationsView } from "@/components/q2c/obligations-view";

export const metadata = {
  title: "Obligations",
  description: "Contract obligations and their due dates, with the workflows that act on them.",
};

export default function Page() {
  return <ObligationsView />;
}
