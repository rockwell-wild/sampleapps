import { toRoute } from "@/lib/api/endpoint";
import { getAccount, patchAccount } from "@/lib/api/endpoints/accounts";

export const GET = toRoute(getAccount);
export const PATCH = toRoute(patchAccount);
