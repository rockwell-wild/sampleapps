import { toRoute } from "@/lib/api/endpoint";
import { removeOrderLinesBatch } from "@/lib/api/endpoints/orders";

export const POST = toRoute(removeOrderLinesBatch);
