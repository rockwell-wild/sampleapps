import { toRoute } from "@/lib/api/endpoint";
import { getContractApproval } from "@/lib/api/endpoints/contracts";

export const GET = toRoute(getContractApproval);
