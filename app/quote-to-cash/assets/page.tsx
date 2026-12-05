import { AssetsList } from "@/components/q2c/assets/assets-list";

export const metadata = {
  title: "Assets",
  description:
    "What each customer owns after signing: the asset ledger that amendments and renewals build on.",
};

export default function Page() {
  return <AssetsList />;
}
