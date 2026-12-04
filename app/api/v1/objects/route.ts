import { toRoute } from "@/lib/api/endpoint";
import { createObject, listObjects } from "@/lib/api/endpoints/objects";

export const GET = toRoute(listObjects);
export const POST = toRoute(createObject);
