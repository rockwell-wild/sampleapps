import { routes } from "@/lib/api/routes";
import { workspaceShare } from "@/lib/api/endpoints/workspace";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: workspaceShare });
