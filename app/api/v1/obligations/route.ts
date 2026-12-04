import { toRoute } from "@/lib/api/endpoint";
import { createObligationEndpoint, listObligations } from "@/lib/api/endpoints/obligations";

export const GET = toRoute(listObligations);
export const POST = toRoute(createObligationEndpoint);
