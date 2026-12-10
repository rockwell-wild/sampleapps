import { routes } from "@/lib/api/routes";
import { getDealRequest, patchDealRequest } from "@/lib/api/endpoints/dealdesk";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: getDealRequest,
  PATCH: patchDealRequest,
});
