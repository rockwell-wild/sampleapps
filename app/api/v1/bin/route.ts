import { routes } from "@/lib/api/routes";
import { binEmpty, binList } from "@/lib/api/endpoints/bin";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: binList,
  DELETE: binEmpty,
});
