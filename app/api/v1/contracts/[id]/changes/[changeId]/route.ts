import { routes } from "@/lib/api/routes";
import { resolveContractChange } from "@/lib/api/endpoints/contracts";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  POST: resolveContractChange,
});
