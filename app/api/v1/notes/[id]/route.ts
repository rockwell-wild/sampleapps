import { routes } from "@/lib/api/routes";
import { deleteNote } from "@/lib/api/endpoints/notes";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ DELETE: deleteNote });
