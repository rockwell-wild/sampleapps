import { routes } from "@/lib/api/routes";
import { getHandoff } from "@/lib/api/endpoints/handoff";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ GET: getHandoff });
