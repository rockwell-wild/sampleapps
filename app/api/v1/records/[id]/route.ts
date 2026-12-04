import { toRoute } from "@/lib/api/endpoint";
import {
  deleteObjectRecord,
  getObjectRecord,
  patchObjectRecord,
} from "@/lib/api/endpoints/objects";

export const GET = toRoute(getObjectRecord);
export const PATCH = toRoute(patchObjectRecord);
export const DELETE = toRoute(deleteObjectRecord);
