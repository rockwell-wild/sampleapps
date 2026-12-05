import { routes } from "@/lib/api/routes";
import { inviteReviewer } from "@/lib/api/endpoints/contracts";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: inviteReviewer });
