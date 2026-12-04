import { toRoute } from "@/lib/api/endpoint";
import { runSaved } from "@/lib/api/endpoints/reports";

export const GET = toRoute(runSaved);
