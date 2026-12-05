import { routes } from "@/lib/api/routes";
import { resetSession } from "@/lib/api/endpoints/session";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: resetSession });
