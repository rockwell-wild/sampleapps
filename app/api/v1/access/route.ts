import { toRoute } from "@/lib/api/endpoint";
import { getAccess, putAccess } from "@/lib/api/endpoints/access";

export const GET = toRoute(getAccess);
export const PUT = toRoute(putAccess);
