import { toRoute } from "@/lib/api/endpoint";
import { createFlow, listFlows } from "@/lib/api/endpoints/flows";

export const GET = toRoute(listFlows);
export const POST = toRoute(createFlow);
