import { routes } from "@/lib/api/routes";
import { deleteContractEndpoint } from "@/lib/api/endpoints/bin";
import { getContract } from "@/lib/api/endpoints/contracts";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: getContract,
  DELETE: deleteContractEndpoint,
});
