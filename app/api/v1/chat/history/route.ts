import { toRoute } from "@/lib/api/endpoint";
import { chatHistory, chatClear } from "@/lib/api/endpoints/chat";

export const GET = toRoute(chatHistory);
export const DELETE = toRoute(chatClear);
