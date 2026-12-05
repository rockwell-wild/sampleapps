import { routes } from "@/lib/api/routes";
import { regenerateAccount } from "@/lib/api/endpoints/accounts";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: regenerateAccount });
