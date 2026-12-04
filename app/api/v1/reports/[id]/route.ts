import { toRoute } from "@/lib/api/endpoint";
import { deleteReport, getReport, patchReport } from "@/lib/api/endpoints/reports";

export const GET = toRoute(getReport);
export const PATCH = toRoute(patchReport);
export const DELETE = toRoute(deleteReport);
