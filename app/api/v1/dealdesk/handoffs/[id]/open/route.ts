import { routes } from "@/lib/api/routes";
import { openHandoff } from "@/lib/api/endpoints/handoff";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: openHandoff });
