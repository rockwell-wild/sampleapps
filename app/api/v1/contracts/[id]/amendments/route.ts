import { toRoute } from "@/lib/api/endpoint";
import { createAmendment } from "@/lib/api/endpoints/amendments";

export const POST = toRoute(createAmendment);
