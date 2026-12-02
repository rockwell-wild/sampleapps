import { toRoute } from "@/lib/api/endpoint";
import { listContracts, createContract } from "@/lib/api/endpoints/contracts";

export const GET = toRoute(listContracts);
export const POST = toRoute(createContract);
