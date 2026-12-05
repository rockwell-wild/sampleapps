import { routes } from "@/lib/api/routes";
import { listAssets } from "@/lib/api/endpoints/assets";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ GET: listAssets });
