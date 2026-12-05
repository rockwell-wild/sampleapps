import { routes } from "@/lib/api/routes";
import { deleteAccountEndpoint } from "@/lib/api/endpoints/bin";
import { getAccount, patchAccount } from "@/lib/api/endpoints/accounts";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: getAccount,
  PATCH: patchAccount,
  DELETE: deleteAccountEndpoint,
});
