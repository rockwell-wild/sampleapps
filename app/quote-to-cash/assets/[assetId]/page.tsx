import { AssetDetail } from "@/components/q2c/assets/asset-detail";

export const metadata = { title: "Asset | Quote-to-Cash" };

export default async function Page({ params }: PageProps<"/quote-to-cash/assets/[assetId]">) {
  const { assetId } = await params;
  return <AssetDetail assetId={assetId} />;
}
