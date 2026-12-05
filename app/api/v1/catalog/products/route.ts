import { routes } from "@/lib/api/routes";
import { listProducts } from "@/lib/api/endpoints/catalog";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ GET: listProducts });
