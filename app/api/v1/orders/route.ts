import { routes } from "@/lib/api/routes";
import { listOrders, createOrder } from "@/lib/api/endpoints/orders";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: listOrders,
  POST: createOrder,
});
