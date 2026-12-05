import { toRoute } from "@/lib/api/endpoint";
import { deletePermset, patchPermset } from "@/lib/api/endpoints/access";

export const PATCH = toRoute(patchPermset);
export const DELETE = toRoute(deletePermset);
