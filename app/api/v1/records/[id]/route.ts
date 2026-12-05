import { routes } from "@/lib/api/routes";
import {
  deleteObjectRecord,
  getObjectRecord,
  patchObjectRecord,
} from "@/lib/api/endpoints/objects";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: getObjectRecord,
  PATCH: patchObjectRecord,
  DELETE: deleteObjectRecord,
});
