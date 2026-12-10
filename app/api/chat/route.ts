import { createUIMessageStreamResponse } from "ai";
import { requestIdFrom } from "@/lib/api/request-id";
import { countMessage, messagesLeft } from "@/lib/api/endpoints/chat";
import { admit, Refusal } from "@/lib/chat/guard";
import { mockModelEnabled } from "@/lib/chat/config";
import { getChatModel } from "@/lib/chat/model";
import { friendly, runChatTurn } from "@/lib/chat/turn";
import { otherMethods } from "@/lib/api/routes";

export const maxDuration = 60;

/** Only POST is served here; every other method gets the API's JSON 405 with `Allow`. */
export const { GET, HEAD, PUT, PATCH, DELETE, OPTIONS } = otherMethods(["POST"]);

const HEADERS = { "cache-control": "no-store" } as const;

/** The server-side count of messages a session has left today, sent as soon as a turn is accepted. */
export const MESSAGES_LEFT_HEADER = "x-chat-messages-left";

const refusalResponse = (r: Refusal, requestId: string) =>
  Response.json(
    { error: { code: r.code, message: r.message, requestId, details: r.details } },
    { status: r.status, headers: { ...HEADERS, "x-request-id": requestId, ...r.headers } },
  );

export async function POST(req: Request): Promise<Response> {
  const requestId = requestIdFrom(req.headers);
  let admitted: Awaited<ReturnType<typeof admit>>;
  try {
    admitted = await admit(req, requestId);
  } catch (e) {
    if (e instanceof Refusal) return refusalResponse(e, requestId);
    console.error("[chat] admit failed", {
      requestId,
      error: e instanceof Error ? e.name : "unknown",
    });
    return Response.json(
      { error: { code: "internal_error", message: "Internal error", requestId } },
      { status: 500, headers: { ...HEADERS, "x-request-id": requestId } },
    );
  }
  const { ip, sid, did, store, message, context, reservation } = admitted;

  try {
    const sent = await countMessage(store, sid);
    const model = await getChatModel();
    const stream = await runChatTurn({
      requestId,
      sid,
      did,
      ip,
      store,
      message,
      context,
      model,
      traceModel: mockModelEnabled() ? "mock" : undefined,
      settle: (tokens) => reservation.settle(tokens),
      signal: req.signal,
    });

    return createUIMessageStreamResponse({
      stream,
      headers: {
        ...HEADERS,
        "x-request-id": requestId,
        [MESSAGES_LEFT_HEADER]: String(messagesLeft(sent)),
      },
    });
  } catch (e) {
    await reservation.settle(0).catch(() => undefined);
    console.error("[chat] failed before streaming", {
      requestId,
      error: e instanceof Error ? e.name : "unknown",
    });
    return Response.json(
      { error: { code: "chat_failed", message: friendly(e), requestId } },
      { status: 500, headers: { ...HEADERS, "x-request-id": requestId } },
    );
  }
}
