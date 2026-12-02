import { toRoute } from "@/lib/api/endpoint";
import { listAccounts, createAccount } from "@/lib/api/endpoints/accounts";

export const GET = toRoute(listAccounts);
export const POST = toRoute(createAccount);
