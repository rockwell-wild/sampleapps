import { routes } from "@/lib/api/routes";
import { deleteReport, getReport, patchReport } from "@/lib/api/endpoints/reports";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: getReport,
  PATCH: patchReport,
  DELETE: deleteReport,
});
