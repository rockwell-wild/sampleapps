import { toRoute } from "@/lib/api/endpoint";
import { chatStatus } from "@/lib/api/endpoints/chat";

export const GET = toRoute(chatStatus);
