import { toRoute } from "@/lib/api/endpoint";
import { createReport, listReports } from "@/lib/api/endpoints/reports";

export const GET = toRoute(listReports);
export const POST = toRoute(createReport);
