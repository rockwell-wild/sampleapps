import { toRoute } from "@/lib/api/endpoint";
import { deleteOrderEndpoint } from "@/lib/api/endpoints/bin";
import { getOrder } from "@/lib/api/endpoints/orders";

export const GET = toRoute(getOrder);
export const DELETE = toRoute(deleteOrderEndpoint);
