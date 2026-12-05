import { routes } from "@/lib/api/routes";
import { restoreStarterFlows } from "@/lib/api/endpoints/flows";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  POST: restoreStarterFlows,
});
