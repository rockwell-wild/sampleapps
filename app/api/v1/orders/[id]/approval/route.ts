import { toRoute } from "@/lib/api/endpoint";
import { decideOrderApproval } from "@/lib/api/endpoints/orders";

export const POST = toRoute(decideOrderApproval);
