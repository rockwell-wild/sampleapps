import { toRoute } from "@/lib/api/endpoint";
import { deleteFlow, patchFlow } from "@/lib/api/endpoints/flows";

export const DELETE = toRoute(deleteFlow);
export const PATCH = toRoute(patchFlow);
