import { LINK_KINDS } from "@/lib/tasks/types";

export { LINK_KINDS };
/** Notes can go on any linkable record, and on obligations. */
export const NOTE_KINDS = [...LINK_KINDS, "obligation"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

/** A free-text note on a record. Stored per session. */
export interface Note {
  id: string;
  kind: NoteKind;
  recordId: string;
  body: string;
  createdAt: string;
}

export const MAX_NOTES = 100;
export const MAX_NOTES_PER_RECORD = 30;
export const MAX_NOTE_LENGTH = 1000;

export type ActivityType =
  "created" | "updated" | "status" | "signed" | "applied" | "related" | "task_done" | "note";

/** One line in a record's timeline. Notes carry their id so the UI can delete them. */
export interface ActivityEvent {
  at: string;
  type: ActivityType;
  title: string;
  detail?: string;
  noteId?: string;
  href?: string;
}
