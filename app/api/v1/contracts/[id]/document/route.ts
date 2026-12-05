import { routes } from "@/lib/api/routes";
import { saveDocument } from "@/lib/api/endpoints/contracts";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ PUT: saveDocument });
