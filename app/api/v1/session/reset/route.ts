import { toRoute } from "@/lib/api/endpoint";
import { resetSession } from "@/lib/api/endpoints/session";

export const POST = toRoute(resetSession);
