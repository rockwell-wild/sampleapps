import { ProductView } from "@/components/q2c/product-view";
import { getProduct } from "@/lib/catalog";

export async function generateMetadata({
  params,
}: PageProps<"/quote-to-cash/catalog/[productId]">) {
  const { productId } = await params;
  return { title: `${getProduct(productId)?.name ?? "Product"} | Quote-to-Cash` };
}

export default async function Page({ params }: PageProps<"/quote-to-cash/catalog/[productId]">) {
  const { productId } = await params;
  return <ProductView productId={productId} />;
}
