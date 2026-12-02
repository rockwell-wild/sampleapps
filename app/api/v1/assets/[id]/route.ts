import { toRoute } from "@/lib/api/endpoint";
import { getAsset } from "@/lib/api/endpoints/assets";

export const GET = toRoute(getAsset);
