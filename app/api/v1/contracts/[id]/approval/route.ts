import { routes } from "@/lib/api/routes";
import { getContractApproval } from "@/lib/api/endpoints/contracts";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: getContractApproval,
});
