import { OrderDetail } from "@/components/q2c/order-detail";

export const metadata = { title: "Order | Quote-to-Cash" };

export default async function Page({ params }: PageProps<"/quote-to-cash/orders/[orderId]">) {
  const { orderId } = await params;
  return <OrderDetail orderId={orderId} />;
}
