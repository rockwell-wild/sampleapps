import { routes } from "@/lib/api/routes";
import { reportSources } from "@/lib/api/endpoints/reports";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ GET: reportSources });
