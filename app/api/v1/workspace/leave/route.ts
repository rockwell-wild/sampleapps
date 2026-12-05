import { routes } from "@/lib/api/routes";
import { workspaceLeave } from "@/lib/api/endpoints/workspace";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: workspaceLeave });
