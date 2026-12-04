import { toRoute } from "@/lib/api/endpoint";
import { getNavigation, putNavigation, resetNavigation } from "@/lib/api/endpoints/navigation";

export const GET = toRoute(getNavigation);
export const PUT = toRoute(putNavigation);
export const DELETE = toRoute(resetNavigation);
