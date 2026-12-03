import { toRoute } from "@/lib/api/endpoint";
import { createNote, listNotes } from "@/lib/api/endpoints/notes";

export const GET = toRoute(listNotes);
export const POST = toRoute(createNote);
