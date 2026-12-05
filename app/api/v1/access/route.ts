import { routes } from "@/lib/api/routes";
import { getAccess, putAccess } from "@/lib/api/endpoints/access";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: getAccess,
  PUT: putAccess,
});
