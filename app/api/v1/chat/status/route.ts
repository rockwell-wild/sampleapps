import { routes } from "@/lib/api/routes";
import { chatStatus } from "@/lib/api/endpoints/chat";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ GET: chatStatus });
