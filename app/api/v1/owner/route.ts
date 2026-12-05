import { routes } from "@/lib/api/routes";
import { transferOwner } from "@/lib/api/endpoints/transfer";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: transferOwner });
