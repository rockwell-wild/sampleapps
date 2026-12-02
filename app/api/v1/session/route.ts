import { toRoute } from "@/lib/api/endpoint";
import { getSession } from "@/lib/api/endpoints/session";

export const GET = toRoute(getSession);
