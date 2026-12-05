import { routes } from "@/lib/api/routes";
import { configureProduct } from "@/lib/api/endpoints/catalog";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: configureProduct });
