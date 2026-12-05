import { routes } from "@/lib/api/routes";
import { decideOrderApproval } from "@/lib/api/endpoints/orders";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  POST: decideOrderApproval,
});
