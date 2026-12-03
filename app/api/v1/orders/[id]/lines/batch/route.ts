import { toRoute } from "@/lib/api/endpoint";
import { addOrderLinesBatch } from "@/lib/api/endpoints/orders";

export const POST = toRoute(addOrderLinesBatch);
