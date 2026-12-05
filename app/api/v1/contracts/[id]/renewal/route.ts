import { routes } from "@/lib/api/routes";
import { startRenewal } from "@/lib/api/endpoints/contracts";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: startRenewal });
