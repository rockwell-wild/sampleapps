import { routes } from "@/lib/api/routes";
import { listAmendments } from "@/lib/api/endpoints/amendments";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ GET: listAmendments });
