import { routes } from "@/lib/api/routes";
import { finalizeOrder } from "@/lib/api/endpoints/orders";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: finalizeOrder });
