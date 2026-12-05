import { routes } from "@/lib/api/routes";
import { getSession } from "@/lib/api/endpoints/session";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ GET: getSession });
