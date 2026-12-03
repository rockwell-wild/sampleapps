import { toRoute } from "@/lib/api/endpoint";
import { deleteNote } from "@/lib/api/endpoints/notes";

export const DELETE = toRoute(deleteNote);
