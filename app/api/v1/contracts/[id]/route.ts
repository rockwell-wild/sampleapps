import { toRoute } from "@/lib/api/endpoint";
import { deleteContractEndpoint } from "@/lib/api/endpoints/bin";
import { getContract } from "@/lib/api/endpoints/contracts";

export const GET = toRoute(getContract);
export const DELETE = toRoute(deleteContractEndpoint);
