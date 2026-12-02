import { toRoute } from "@/lib/api/endpoint";
import { listAssets } from "@/lib/api/endpoints/assets";

export const GET = toRoute(listAssets);
