import { toRoute } from "@/lib/api/endpoint";
import { workspaceStatus } from "@/lib/api/endpoints/workspace";

export const GET = toRoute(workspaceStatus);
