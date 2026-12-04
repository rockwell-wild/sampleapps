import { toRoute } from "@/lib/api/endpoint";
import { runAdHoc } from "@/lib/api/endpoints/reports";

export const POST = toRoute(runAdHoc);
