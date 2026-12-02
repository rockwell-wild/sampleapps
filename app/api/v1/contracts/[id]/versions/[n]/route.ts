import { toRoute } from "@/lib/api/endpoint";
import { getContractVersion } from "@/lib/api/endpoints/contracts";

export const GET = toRoute(getContractVersion);
