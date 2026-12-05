import { routes } from "@/lib/api/routes";
import { createAmendment } from "@/lib/api/endpoints/amendments";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: createAmendment });
