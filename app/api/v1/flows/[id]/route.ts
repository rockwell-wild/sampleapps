import { routes } from "@/lib/api/routes";
import { deleteFlow, patchFlow } from "@/lib/api/endpoints/flows";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  PATCH: patchFlow,
  DELETE: deleteFlow,
});
