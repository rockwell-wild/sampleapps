import { routes } from "@/lib/api/routes";
import { listAccounts, createAccount } from "@/lib/api/endpoints/accounts";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: listAccounts,
  POST: createAccount,
});
