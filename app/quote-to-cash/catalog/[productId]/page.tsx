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
  const sp = await searchParams;
  const { build, order } = sp;
  const orderId =
    typeof order === "string" && /^ord_[a-z0-9]{1,20}$/.test(order) ? order : undefined;
  return (
    <ProductView
      productId={productId}
      initialBuild={typeof build === "string" ? build : undefined}
      orderId={orderId}
    />
  );
}
