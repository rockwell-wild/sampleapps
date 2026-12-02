import { toRoute } from "@/lib/api/endpoint";
import { getProductEndpoint } from "@/lib/api/endpoints/catalog";

export const GET = toRoute(getProductEndpoint);
