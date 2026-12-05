import { routes } from "@/lib/api/routes";
import { createObligationEndpoint, listObligations } from "@/lib/api/endpoints/obligations";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: listObligations,
  POST: createObligationEndpoint,
});
