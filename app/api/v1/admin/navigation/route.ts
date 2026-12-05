import { routes } from "@/lib/api/routes";
import { getNavigation, putNavigation, resetNavigation } from "@/lib/api/endpoints/navigation";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: getNavigation,
  PUT: putNavigation,
  DELETE: resetNavigation,
});
