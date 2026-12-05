import { routes } from "@/lib/api/routes";
import { deleteObject, getObject, patchObject } from "@/lib/api/endpoints/objects";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: getObject,
  PATCH: patchObject,
  DELETE: deleteObject,
});
