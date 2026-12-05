import { routes } from "@/lib/api/routes";
import { runDashboard } from "@/lib/api/endpoints/dashboards";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: runDashboard });
