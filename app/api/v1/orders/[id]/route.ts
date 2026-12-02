import { toRoute } from "@/lib/api/endpoint";
import { getOrder } from "@/lib/api/endpoints/orders";

export const GET = toRoute(getOrder);
