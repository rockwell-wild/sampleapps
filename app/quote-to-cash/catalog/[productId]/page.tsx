import { notFound } from "next/navigation";
import { ProductView } from "@/components/q2c/product-view";
import { getProduct } from "@/lib/catalog";
import { shareMeta } from "@/lib/site";
import { isId } from "@/lib/ids";

export async function generateMetadata({
  params,
}: PageProps<"/quote-to-cash/catalog/[productId]">) {
  const { productId } = await params;
  const product = getProduct(productId);
  if (!product) return { title: "Product" };
  // Product pages are the same for every visitor, so each keeps its own canonical URL.
  return {
    title: product.name,
    ...shareMeta({
      title: `${product.name} | Quote-to-Cash`,
      description: product.description,
      path: `/quote-to-cash/catalog/${product.id}`,
    }),
  };
}

export default async function Page({
  params,
  searchParams,
}: PageProps<"/quote-to-cash/catalog/[productId]">) {
  const { productId } = await params;
  // The catalog is static: an unknown product is a real 404, not a 200 page that says so.
  if (!getProduct(productId)) notFound();
  const sp = await searchParams;
  const { build, order } = sp;
  const orderId = isId("ord", order) ? order : undefined;
  return (
    <ProductView
      productId={productId}
      initialBuild={typeof build === "string" ? build : undefined}
      orderId={orderId}
    />
  );
}
