import { toRoute } from "@/lib/api/endpoint";
import { arrangeOrderLines } from "@/lib/api/endpoints/orders";

export const PATCH = toRoute(arrangeOrderLines);
