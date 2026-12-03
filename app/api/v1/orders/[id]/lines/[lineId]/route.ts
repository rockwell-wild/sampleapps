import { toRoute } from "@/lib/api/endpoint";
import { adjustOrderLine, removeOrderLine } from "@/lib/api/endpoints/orders";

export const DELETE = toRoute(removeOrderLine);
export const PATCH = toRoute(adjustOrderLine);
