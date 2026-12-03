import { PricingSheet } from "@/components/q2c/pricing-sheet";

export const metadata = { title: "Pricing sheet | Quote-to-Cash" };

export default async function Page({ params }: PageProps<"/quote-to-cash/orders/[orderId]/sheet">) {
  const { orderId } = await params;
  return <PricingSheet orderId={orderId} />;
}
