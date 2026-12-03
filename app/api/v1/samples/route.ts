import { toRoute } from "@/lib/api/endpoint";
import { loadSample } from "@/lib/api/endpoints/samples";

export const POST = toRoute(loadSample);
