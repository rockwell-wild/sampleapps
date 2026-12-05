import { routes } from "@/lib/api/routes";
import { getContractVersion } from "@/lib/api/endpoints/contracts";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ GET: getContractVersion });
