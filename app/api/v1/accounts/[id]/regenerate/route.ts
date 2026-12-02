import { toRoute } from "@/lib/api/endpoint";
import { regenerateAccount } from "@/lib/api/endpoints/accounts";

export const POST = toRoute(regenerateAccount);
