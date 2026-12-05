import { routes } from "@/lib/api/routes";
import { createReport, listReports } from "@/lib/api/endpoints/reports";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: listReports,
  POST: createReport,
});
