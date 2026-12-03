import { toRoute } from "@/lib/api/endpoint";
import { deleteAccountEndpoint } from "@/lib/api/endpoints/bin";
import { getAccount, patchAccount } from "@/lib/api/endpoints/accounts";

export const GET = toRoute(getAccount);
export const PATCH = toRoute(patchAccount);
export const DELETE = toRoute(deleteAccountEndpoint);
