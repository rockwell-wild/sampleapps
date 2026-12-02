import { toRoute } from "@/lib/api/endpoint";
import { listAmendments } from "@/lib/api/endpoints/amendments";

export const GET = toRoute(listAmendments);
