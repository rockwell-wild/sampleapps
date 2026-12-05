import { routes } from "@/lib/api/routes";
import { createDashboard, listDashboards } from "@/lib/api/endpoints/dashboards";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: listDashboards,
  POST: createDashboard,
});
