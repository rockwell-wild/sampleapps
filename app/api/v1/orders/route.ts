import { toRoute } from "@/lib/api/endpoint";
import { listOrders, createOrder } from "@/lib/api/endpoints/orders";

export const GET = toRoute(listOrders);
export const POST = toRoute(createOrder);
