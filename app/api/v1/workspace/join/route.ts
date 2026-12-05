import { routes } from "@/lib/api/routes";
import { workspaceJoin } from "@/lib/api/endpoints/workspace";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: workspaceJoin });
