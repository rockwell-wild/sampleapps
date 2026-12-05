import { routes } from "@/lib/api/routes";
import { deletePermset, patchPermset } from "@/lib/api/endpoints/access";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  PATCH: patchPermset,
  DELETE: deletePermset,
});
