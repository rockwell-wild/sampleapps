import { toRoute } from "@/lib/api/endpoint";
import { searchEndpoint } from "@/lib/api/endpoints/search";

export const GET = toRoute(searchEndpoint);
