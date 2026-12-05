import { routes } from "@/lib/api/routes";
import { runAdHoc } from "@/lib/api/endpoints/reports";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: runAdHoc });
