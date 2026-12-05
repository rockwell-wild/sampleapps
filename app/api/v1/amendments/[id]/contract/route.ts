import { routes } from "@/lib/api/routes";
import { createAmendmentContract } from "@/lib/api/endpoints/amendments";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  POST: createAmendmentContract,
});
