import { routes } from "@/lib/api/routes";
import { exportEndpoint } from "@/lib/api/endpoints/export";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ GET: exportEndpoint });
