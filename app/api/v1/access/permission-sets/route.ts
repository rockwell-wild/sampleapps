import { routes } from "@/lib/api/routes";
import { createPermset, listPermsets } from "@/lib/api/endpoints/access";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: listPermsets,
  POST: createPermset,
});
