import { routes } from "@/lib/api/routes";
import { transitionContract } from "@/lib/api/endpoints/contracts";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  POST: transitionContract,
});
