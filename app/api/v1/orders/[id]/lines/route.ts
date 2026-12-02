import { toRoute } from "@/lib/api/endpoint";
import { addOrderLine } from "@/lib/api/endpoints/orders";

export const POST = toRoute(addOrderLine);
