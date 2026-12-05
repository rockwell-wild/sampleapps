import { routes } from "@/lib/api/routes";
import { searchEndpoint } from "@/lib/api/endpoints/search";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ GET: searchEndpoint });
