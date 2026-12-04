import { toRoute } from "@/lib/api/endpoint";
import { runDashboard } from "@/lib/api/endpoints/dashboards";

export const POST = toRoute(runDashboard);
