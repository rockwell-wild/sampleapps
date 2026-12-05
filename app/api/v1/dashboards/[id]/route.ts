import { routes } from "@/lib/api/routes";
import { deleteDashboard, getDashboard, patchDashboard } from "@/lib/api/endpoints/dashboards";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: getDashboard,
  PATCH: patchDashboard,
  DELETE: deleteDashboard,
});
