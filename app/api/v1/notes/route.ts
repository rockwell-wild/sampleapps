import { routes } from "@/lib/api/routes";
import { createNote, listNotes } from "@/lib/api/endpoints/notes";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: listNotes,
  POST: createNote,
});
