import { toRoute } from "@/lib/api/endpoint";
import { createDashboard, listDashboards } from "@/lib/api/endpoints/dashboards";

export const GET = toRoute(listDashboards);
export const POST = toRoute(createDashboard);
