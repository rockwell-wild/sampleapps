import { routes } from "@/lib/api/routes";
import { runSaved } from "@/lib/api/endpoints/reports";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ GET: runSaved });
