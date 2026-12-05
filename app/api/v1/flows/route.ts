import { routes } from "@/lib/api/routes";
import { createFlow, listFlows } from "@/lib/api/endpoints/flows";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: listFlows,
  POST: createFlow,
});
