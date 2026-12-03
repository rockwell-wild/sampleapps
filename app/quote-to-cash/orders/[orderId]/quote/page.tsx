import { QuoteDocument } from "@/components/q2c/quote-document";

export const metadata = { title: "Quote | Quote-to-Cash" };

export default async function Page({ params }: PageProps<"/quote-to-cash/orders/[orderId]/quote">) {
  const { orderId } = await params;
  return <QuoteDocument orderId={orderId} />;
}
