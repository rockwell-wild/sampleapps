import { toRoute } from "@/lib/api/endpoint";
import { signContractEndpoint } from "@/lib/api/endpoints/contracts";

export const POST = toRoute(signContractEndpoint);
