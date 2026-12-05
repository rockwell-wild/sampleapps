import { routes } from "@/lib/api/routes";
import { loadSample } from "@/lib/api/endpoints/samples";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: loadSample });
