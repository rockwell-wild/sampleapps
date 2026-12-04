import { ProductView } from "@/components/q2c/product-view";
import { getProduct } from "@/lib/catalog";

export async function generateMetadata({
  params,
}: PageProps<"/quote-to-cash/catalog/[productId]">) {
  const { productId } = await params;
  return { title: `${getProduct(productId)?.name ?? "Product"} | Quote-to-Cash` };
}

export default async function Page({
  params,
  searchParams,
}: PageProps<"/quote-to-cash/catalog/[productId]">) {
  const { productId } = await params;
  const { build } = await searchParams;
  return (
    <ProductView
      productId={productId}
      initialBuild={typeof build === "string" ? build : undefined}
    />
  );
}
