import "server-only";
import { z } from "zod";
import { need } from "@/lib/access/enforce";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineEndpoint, json, type HandlerCtx } from "@/lib/api/endpoint";
import { note, noteList } from "@/lib/api/responses/work";
import { ok } from "@/lib/api/responses/kit";
import {
  deleteRecord,
  getRecord,
  listRecords,
  newId,
  putRecord,
  type Kind,
} from "@/lib/data/records";
import {
  NOTE_KINDS,
  MAX_NOTES,
  MAX_NOTES_PER_RECORD,
  MAX_NOTE_LENGTH,
  type Note,
} from "@/lib/notes/types";

export const recordRef = {
  kind: z.enum(NOTE_KINDS),
  id: z.string().regex(/^[a-z]{3}_[a-z0-9]{8}$/),
};

export async function requireRecord(ctx: HandlerCtx, kind: Kind, id: string) {
  if (!(await getRecord(ctx, kind, id))) throw notFound("Record");
}

/** GET /api/v1/notes?kind=&id= : newest first. */
export const listNotes = defineEndpoint({
  name: "notes.list",
  method: "GET",
  path: "/api/v1/notes",
  output: noteList,
  input: z.strictObject(recordRef),
  async run(ctx, input) {
    await need(ctx, `${input.kind}:read`);
    await requireRecord(ctx, input.kind, input.id);
    const all = await listRecords<Note>(ctx, "note");
    const data = all.filter((n) => n.kind === input.kind && n.recordId === input.id).reverse();
    return json({ data });
  },
});

export const createNote = defineEndpoint({
  name: "notes.create",
  method: "POST",
  path: "/api/v1/notes",
  output: note,
  input: z.strictObject({
    kind: recordRef.kind,
    id: recordRef.id,
    body: z.string().trim().min(1).max(MAX_NOTE_LENGTH),
  }),
  async run(ctx, input) {
    await need(ctx, `${input.kind}:read`);
    await need(ctx, "task:create");
    await requireRecord(ctx, input.kind, input.id);
    const all = await listRecords<Note>(ctx, "note");
    if (all.length >= MAX_NOTES)
      throw new ApiError(409, "limit_reached", `At most ${MAX_NOTES} notes per demo session`);
    if (all.filter((n) => n.recordId === input.id).length >= MAX_NOTES_PER_RECORD)
      throw new ApiError(
        409,
        "limit_reached",
        `At most ${MAX_NOTES_PER_RECORD} notes on one record`,
      );
    const note: Note = {
      id: newId("not"),
      kind: input.kind,
      recordId: input.id,
      body: input.body,
      createdAt: new Date().toISOString(),
    };
    await putRecord(ctx, "note", note, true);
    return json(note, 201);
  },
});

export const deleteNote = defineEndpoint({
  name: "notes.delete",
  method: "DELETE",
  path: "/api/v1/notes/:id",
  output: ok,
  async run(ctx) {
    if (!(await getRecord<Note>(ctx, "note", ctx.params.id!))) throw notFound("Note");
    await deleteRecord(ctx, "note", ctx.params.id!);
    return json({ ok: true });
  },
});
