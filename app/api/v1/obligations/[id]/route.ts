import { toRoute } from "@/lib/api/endpoint";
import { deleteObligation, patchObligation } from "@/lib/api/endpoints/obligations";

export const DELETE = toRoute(deleteObligation);
export const PATCH = toRoute(patchObligation);
