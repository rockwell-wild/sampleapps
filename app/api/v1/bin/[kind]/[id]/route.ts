import { toRoute } from "@/lib/api/endpoint";
import { binPurge } from "@/lib/api/endpoints/bin";

export const DELETE = toRoute(binPurge);
