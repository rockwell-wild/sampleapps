import { OrdersView } from "@/components/q2c/orders-view";

export const metadata = {
  title: "Orders",
  description:
    "Every order in your session, with net totals, status and the contract each one led to.",
};

export default function Page() {
  return <OrdersView />;
}
