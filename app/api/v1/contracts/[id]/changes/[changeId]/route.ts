import { toRoute } from "@/lib/api/endpoint";
import { resolveContractChange } from "@/lib/api/endpoints/contracts";

export const POST = toRoute(resolveContractChange);
