import { routes } from "@/lib/api/routes";
import { createObject, listObjects } from "@/lib/api/endpoints/objects";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: listObjects,
  POST: createObject,
});
