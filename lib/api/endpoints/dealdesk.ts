import "server-only";
import { z } from "zod";
import { ApiError } from "@/lib/api/errors";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { dealRequestView } from "@/lib/api/responses/assistant";
import { dealRequestSchema, type DealRequest } from "@/lib/dealdesk/request";
import { getRequest, reviseRequest, type StoredRequest } from "@/lib/dealdesk/store";
import { summarizeRequest } from "@/lib/dealdesk/summary";

/**
 * The review card's API. A deal request is read and edited by reference; an edit is validated as strictly
 * as an extraction and saved as a new version, so a chat message that names the old version is refused.
 */

const reqId = z.string().regex(/^dr_[a-z0-9]{8}$/);

export const requestView = (rec: StoredRequest) => ({
  id: rec.id,
  version: rec.version,
  source: rec.source,
  expiresAt: rec.expiresAt,
  request: rec.request,
  dropped: rec.dropped,
  summary: summarizeRequest(rec, rec.request),
});
export type RequestView = ReturnType<typeof requestView>;

const fail = (r: { code: string; message: string; latest?: number }) =>
  new ApiError(r.code === "not_found" ? 404 : r.code === "expired" ? 410 : 409, r.code, r.message, {
    ...(r.latest ? { latest: r.latest } : {}),
  });

export const getDealRequest = defineEndpoint({
  name: "dealdesk.getRequest",
  method: "GET",
  path: "/api/v1/dealdesk/requests/:id",
  output: dealRequestView,
  async run(ctx) {
    if (!reqId.safeParse(ctx.params.id).success)
      throw fail({ code: "not_found", message: "No deal request with that id." });
    const r = await getRequest(ctx.store, ctx.sid, ctx.params.id!);
    if (!r.ok) throw fail(r);
    return json(requestView(r.rec));
  },
});

/** Evidence stays only for fields the visitor did not change. */
function keptEvidence(before: DealRequest, after: Omit<DealRequest, "evidence">) {
  const at = (obj: unknown, path: string) =>
    path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);
  const out: Record<string, string> = {};
  for (const [path, quote] of Object.entries(before.evidence)) {
    if (JSON.stringify(at(before, path)) === JSON.stringify(at(after, path))) out[path] = quote;
  }
  return out;
}

export const patchDealRequest = defineEndpoint({
  name: "dealdesk.reviseRequest",
  method: "PATCH",
  path: "/api/v1/dealdesk/requests/:id",
  output: dealRequestView,
  input: z.strictObject({
    /** The version being edited, named rev like every other PATCH so a stale edit is refused the same way. */
    rev: z.number().int().min(1),
    request: dealRequestSchema.omit({ evidence: true }),
  }),
  async run(ctx, input) {
    if (!reqId.safeParse(ctx.params.id).success)
      throw fail({ code: "not_found", message: "No deal request with that id." });
    const cur = await getRequest(ctx.store, ctx.sid, ctx.params.id!, input.rev);
    if (!cur.ok) throw fail(cur);
    const next: DealRequest = {
      ...input.request,
      evidence: keptEvidence(cur.rec.request, input.request),
    };
    const r = await reviseRequest(ctx.store, ctx.sid, ctx.params.id!, input.rev, next);
    if (!r.ok) throw fail(r);
    return json(requestView(r.rec));
  },
});
