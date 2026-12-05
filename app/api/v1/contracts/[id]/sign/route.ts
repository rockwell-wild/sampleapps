import { routes } from "@/lib/api/routes";
import { signContractEndpoint } from "@/lib/api/endpoints/contracts";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  POST: signContractEndpoint,
});
