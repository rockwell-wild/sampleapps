import { routes } from "@/lib/api/routes";
import { workspaceStatus } from "@/lib/api/endpoints/workspace";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ GET: workspaceStatus });
