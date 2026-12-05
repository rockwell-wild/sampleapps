import { routes } from "@/lib/api/routes";
import { deleteOrderEndpoint } from "@/lib/api/endpoints/bin";
import { getOrder } from "@/lib/api/endpoints/orders";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: getOrder,
  DELETE: deleteOrderEndpoint,
});
