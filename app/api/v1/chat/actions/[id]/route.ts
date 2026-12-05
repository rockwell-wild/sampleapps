import { routes } from "@/lib/api/routes";
import { getChatAction, decideChatAction } from "@/lib/api/endpoints/chat";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: getChatAction,
  POST: decideChatAction,
});
