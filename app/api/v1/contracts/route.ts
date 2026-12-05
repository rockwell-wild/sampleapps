import { routes } from "@/lib/api/routes";
import { listContracts, createContract } from "@/lib/api/endpoints/contracts";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: listContracts,
  POST: createContract,
});
