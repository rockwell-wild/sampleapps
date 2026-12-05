import { routes } from "@/lib/api/routes";
import { createObjectRecord, listObjectRecords } from "@/lib/api/endpoints/objects";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: listObjectRecords,
  POST: createObjectRecord,
});
