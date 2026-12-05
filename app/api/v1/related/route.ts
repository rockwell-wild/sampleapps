import { routes } from "@/lib/api/routes";
import { listRelated } from "@/lib/api/endpoints/related";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ GET: listRelated });
