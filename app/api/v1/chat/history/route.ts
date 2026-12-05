import { routes } from "@/lib/api/routes";
import { chatHistory, chatClear } from "@/lib/api/endpoints/chat";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: chatHistory,
  DELETE: chatClear,
});
