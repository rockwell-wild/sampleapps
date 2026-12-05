import { toRoute } from "@/lib/api/endpoint";
import { createPermset, listPermsets } from "@/lib/api/endpoints/access";

export const GET = toRoute(listPermsets);
export const POST = toRoute(createPermset);
