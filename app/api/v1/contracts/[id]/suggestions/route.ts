import { routes } from "@/lib/api/routes";
import { suggestEdit } from "@/lib/api/endpoints/contracts";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: suggestEdit });
