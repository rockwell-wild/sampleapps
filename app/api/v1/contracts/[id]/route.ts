import { toRoute } from "@/lib/api/endpoint";
import { getContract } from "@/lib/api/endpoints/contracts";

export const GET = toRoute(getContract);
