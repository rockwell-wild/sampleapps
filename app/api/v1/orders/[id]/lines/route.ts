import { routes } from "@/lib/api/routes";
import { addOrderLine, editOrderLinesBatch } from "@/lib/api/endpoints/orders";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  POST: addOrderLine,
  PATCH: editOrderLinesBatch,
});
