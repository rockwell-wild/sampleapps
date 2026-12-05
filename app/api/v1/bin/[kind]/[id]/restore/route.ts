import { routes } from "@/lib/api/routes";
import { binRestore } from "@/lib/api/endpoints/bin";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: binRestore });
