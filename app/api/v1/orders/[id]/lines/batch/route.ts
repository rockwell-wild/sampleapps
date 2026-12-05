import { routes } from "@/lib/api/routes";
import { addOrderLinesBatch } from "@/lib/api/endpoints/orders";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  POST: addOrderLinesBatch,
});
