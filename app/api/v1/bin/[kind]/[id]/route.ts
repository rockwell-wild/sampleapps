import { routes } from "@/lib/api/routes";
import { binPurge } from "@/lib/api/endpoints/bin";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ DELETE: binPurge });
