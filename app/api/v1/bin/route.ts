import { toRoute } from "@/lib/api/endpoint";
import { binEmpty, binList } from "@/lib/api/endpoints/bin";

export const GET = toRoute(binList);
export const DELETE = toRoute(binEmpty);
