import { toRoute } from "@/lib/api/endpoint";
import { addOrderLine, editOrderLinesBatch } from "@/lib/api/endpoints/orders";

export const POST = toRoute(addOrderLine);
export const PATCH = toRoute(editOrderLinesBatch);
