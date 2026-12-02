import { toRoute } from "@/lib/api/endpoint";
import { removeOrderLine } from "@/lib/api/endpoints/orders";

export const DELETE = toRoute(removeOrderLine);
