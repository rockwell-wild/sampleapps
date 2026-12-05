import { routes } from "@/lib/api/routes";
import { quoteLine } from "@/lib/api/endpoints/pricing";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: quoteLine });
