import { z } from "zod";
import { requestIdFrom } from "@/lib/api/request-id";
import { requestView } from "@/lib/api/endpoints/dealdesk";
import { admitWith, Refusal } from "@/lib/chat/guard";
import { CHAT, modelId } from "@/lib/chat/config";
import { getChatModel } from "@/lib/chat/model";
import { friendly } from "@/lib/chat/turn";
import { verify } from "@/lib/dealdesk/evidence";
import { injectionSignals } from "@/lib/dealdesk/injection";
import { ExtractionBusy, ExtractionFailed, extractDealRequest } from "@/lib/dealdesk/extract";
import { MAX_PASTE_CHARS, MIN_PASTE_CHARS, sanitizePaste } from "@/lib/dealdesk/request";
import { saveRequest } from "@/lib/dealdesk/store";
import { otherMethods } from "@/lib/api/routes";
import { BODY_LIMITS } from "@/lib/rate-limit/policies";

export const maxDuration = 60;

/** Only POST is served here; every other method gets the API's JSON 405 with `Allow`. */
export const { GET, HEAD, PUT, PATCH, DELETE, OPTIONS } = otherMethods(["POST"]);

const HEADERS = { "cache-control": "no-store" } as const;

/** The paste, as data: control and invisible characters removed before the length check. */
const pasteSchema = z.strictObject({
  text: z
    .string()
    .max(MAX_PASTE_CHARS * 2)
    .transform(sanitizePaste)
    .pipe(
      z
        .string()
        .trim()
        .min(MIN_PASTE_CHARS, "Paste the email or RFP text")
        .max(MAX_PASTE_CHARS, `At most ${MAX_PASTE_CHARS.toLocaleString("en-US")} characters`),
    ),
});

const reply = (
  status: number,
  body: unknown,
  requestId: string,
  headers: Record<string, string> = {},
) =>
  Response.json(body, { status, headers: { ...HEADERS, "x-request-id": requestId, ...headers } });

/**
 * "Quote from email or RFP": the one model call that reads a pasted email. It goes through every chat
 * gate (kill switch, bot check, origin, session, per-IP limits, the daily token budget) plus its own
 * limit of 5 a day per session, and reserves more tokens than a chat turn. The email is never stored
 * or logged: only the verified request is kept, by reference, and only metadata is logged.
 */
export async function POST(req: Request): Promise<Response> {
  const requestId = requestIdFrom(req.headers);
  let admitted: Awaited<ReturnType<typeof admitWith<z.infer<typeof pasteSchema>>>>;
  try {
    admitted = await admitWith(req, requestId, {
      bodyLimit: BODY_LIMITS.paste,
      schema: pasteSchema,
      policies: [
        { policy: "chatIpHour", key: "ip" },
        { policy: "chatIpDay", key: "ip" },
        { policy: "dealdeskPasteSession", key: "sid" },
      ],
      reserveTokens: CHAT.pasteReserve,
    });
  } catch (e) {
    if (e instanceof Refusal)
      return reply(
        e.status,
        { error: { code: e.code, message: e.message, requestId, details: e.details } },
        requestId,
        e.headers,
      );
    console.error("[dealdesk] admit failed", {
      requestId,
      error: e instanceof Error ? e.name : "unknown",
    });
    return reply(
      500,
      { error: { code: "internal_error", message: "Internal error", requestId } },
      requestId,
    );
  }
  const { sid, store, body, reservation } = admitted;
  let tokens = 0;
  try {
    const id = modelId();
    const result = await extractDealRequest({
      model: await getChatModel(),
      modelId: id,
      email: body.text,
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(CHAT.requestTimeoutMs)]),
    });
    tokens = result.tokens;
    const { request, dropped } = verify(result.wire, body.text);
    const rec = await saveRequest(store, sid, request, dropped, {
      signals: injectionSignals(body.text),
    });
    // Metadata only: never the email, the quotes or any extracted value.
    console.info("[dealdesk] extracted", {
      requestId,
      tokens,
      mode: result.mode,
      repaired: result.repaired,
      lines: request.lines.length,
      dropped: dropped.length,
    });
    return reply(201, { request: requestView(rec) }, requestId);
  } catch (e) {
    const status = e instanceof ExtractionBusy ? 429 : e instanceof ExtractionFailed ? 422 : 500;
    console.error("[dealdesk] extraction failed", {
      requestId,
      status,
      error: e instanceof Error ? e.name : "unknown",
    });
    const message =
      e instanceof ExtractionBusy
        ? friendly(e.cause)
        : e instanceof ExtractionFailed
          ? "The email could not be read into a deal request. Try a shorter or plainer paste."
          : friendly(e);
    return reply(
      status,
      { error: { code: status === 429 ? "busy" : "extract_failed", message, requestId } },
      requestId,
    );
  } finally {
    await reservation.settle(Math.max(tokens, 1)).catch(() => undefined);
  }
}
