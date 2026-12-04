import { toRoute } from "@/lib/api/endpoint";
import { deleteDashboard, getDashboard, patchDashboard } from "@/lib/api/endpoints/dashboards";

export const GET = toRoute(getDashboard);
export const PATCH = toRoute(patchDashboard);
export const DELETE = toRoute(deleteDashboard);
