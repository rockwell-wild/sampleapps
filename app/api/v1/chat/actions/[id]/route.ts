import { toRoute } from "@/lib/api/endpoint";
import { getChatAction, decideChatAction } from "@/lib/api/endpoints/chat";

export const GET = toRoute(getChatAction);
export const POST = toRoute(decideChatAction);
