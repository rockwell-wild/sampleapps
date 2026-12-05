import { routes } from "@/lib/api/routes";
import { getAmendment, patchAmendment } from "@/lib/api/endpoints/amendments";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: getAmendment,
  PATCH: patchAmendment,
});
