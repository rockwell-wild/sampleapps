import { toRoute } from "@/lib/api/endpoint";
import { listRelated } from "@/lib/api/endpoints/related";

export const GET = toRoute(listRelated);
