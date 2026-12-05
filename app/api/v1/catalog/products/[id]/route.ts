import { routes } from "@/lib/api/routes";
import { getProductEndpoint } from "@/lib/api/endpoints/catalog";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ GET: getProductEndpoint });
