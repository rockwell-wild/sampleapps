import { routes } from "@/lib/api/routes";
import { getChatRun } from "@/lib/api/endpoints/chat";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ GET: getChatRun });
