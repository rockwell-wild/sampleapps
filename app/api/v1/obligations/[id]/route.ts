import { routes } from "@/lib/api/routes";
import { deleteObligation, patchObligation } from "@/lib/api/endpoints/obligations";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  PATCH: patchObligation,
  DELETE: deleteObligation,
});
