import { toRoute } from "@/lib/api/endpoint";
import { getAmendment, patchAmendment } from "@/lib/api/endpoints/amendments";

export const GET = toRoute(getAmendment);
export const PATCH = toRoute(patchAmendment);
