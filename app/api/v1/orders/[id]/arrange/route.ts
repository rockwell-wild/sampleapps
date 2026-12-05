import { routes } from "@/lib/api/routes";
import { arrangeOrderLines } from "@/lib/api/endpoints/orders";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  PATCH: arrangeOrderLines,
});
