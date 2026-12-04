import { toRoute } from "@/lib/api/endpoint";
import { deleteObject, getObject, patchObject } from "@/lib/api/endpoints/objects";

export const GET = toRoute(getObject);
export const PATCH = toRoute(patchObject);
export const DELETE = toRoute(deleteObject);
