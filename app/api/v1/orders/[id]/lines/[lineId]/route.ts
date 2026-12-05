import { routes } from "@/lib/api/routes";
import { adjustOrderLine, removeOrderLine } from "@/lib/api/endpoints/orders";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  PATCH: adjustOrderLine,
  DELETE: removeOrderLine,
});
