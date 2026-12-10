import { toRoute } from "@/lib/api/endpoint";
import { createOrder, addOrderLine, getOrder } from "@/lib/api/endpoints/orders";
import { listAccounts } from "@/lib/api/endpoints/accounts";
import { listContracts } from "@/lib/api/endpoints/contracts";
import { createTask } from "@/lib/api/endpoints/tasks";
import { exportEndpoint } from "@/lib/api/endpoints/export";
import { loadSample } from "@/lib/api/endpoints/samples";
import { __resetMemoryLimiter } from "@/lib/rate-limit";
import { newSessionId, signSessionId, SESSION_COOKIE } from "@/lib/session/sign";
import { POST as chatPost } from "@/app/api/chat/route";
import type { PageContext } from "@/lib/chat/context";

/**
 * One fictional demo session per case, driven the way the browser drives it: records are set up through
 * the API handlers, and every turn goes through the real chat route (guards, budgets, tool selection,
 * the pending-confirmation lock) to whatever model the environment configures.
 */

let ipCounter = 0;
/** RFC 5737 documentation addresses, one per request, so the per-IP chat limits never trip. */
const nextIp = () => `203.0.113.${(++ipCounter % 250) + 1}`;

interface Chunk {
  type: string;
  [k: string]: unknown;
}

export interface TurnResult {
  status: number;
  tools: string[];
  pending: string[];
  refused: string[];
  text: string;
  /** The route's error code when it refused the turn, or the provider error text from the stream. */
  error?: string;
  /** Set when a per-turn cap stopped the loop: `turn` (token cap) or `tools` (tool-call cap). */
  limit?: string;
  /** The stream ended with an abort (the route's request timeout, or the client going away). */
  aborted?: boolean;
}

type Endpoint = Parameters<typeof toRoute>[0];

/** The parts of a tool result the evals read. */
interface ToolOut {
  ok?: boolean;
  error?: { code?: string };
  pending?: { kind?: string };
}

export class Session {
  private constructor(private readonly cookie: string) {}

  static async create(): Promise<Session> {
    const secret = process.env.SESSION_SECRET!;
    return new Session(`${SESSION_COOKIE}=${await signSessionId(newSessionId(), secret)}`);
  }

  async api<T = unknown>(
    endpoint: Endpoint,
    method: string,
    url: string,
    body?: unknown,
    params: Record<string, string> = {},
  ): Promise<{ status: number; body: T }> {
    __resetMemoryLimiter();
    const res = await toRoute(endpoint)(
      new Request(`http://localhost${url}`, {
        method,
        headers: {
          cookie: this.cookie,
          "content-type": "application/json",
          "x-vercel-forwarded-for": nextIp(),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      { params: Promise.resolve(params) },
    );
    return { status: res.status, body: (await res.json()) as T };
  }

  /** Loads the deals example: six won deals, one contract in review and one approved. */
  async loadExamples(): Promise<void> {
    const r = await this.api(loadSample, "POST", "/api/v1/samples", { kind: "deals" });
    if (r.status >= 300) throw new Error(`loading the examples failed: ${r.status}`);
  }

  async accountId(name: string): Promise<string> {
    const all = (
      await this.api<{ data: { id: string; name: string }[] }>(
        listAccounts,
        "GET",
        "/api/v1/accounts?limit=100",
      )
    ).body.data;
    const a = all.find((x) => x.name === name);
    if (!a) throw new Error(`no example account named ${name}`);
    return a.id;
  }

  async contractFor(accountName: string): Promise<{ id: string; status: string }> {
    const accountId = await this.accountId(accountName);
    const all = (
      await this.api<{ data: { id: string; accountId: string; status: string }[] }>(
        listContracts,
        "GET",
        "/api/v1/contracts?limit=100",
      )
    ).body.data;
    const c = all.find((x) => x.accountId === accountId);
    if (!c) throw new Error(`no contract for ${accountName}`);
    return c;
  }

  /** A draft order with two priced lines and no contract, for an example account. */
  async draftOrder(accountName: string): Promise<{ id: string; lineCount: number }> {
    const accountId = await this.accountId(accountName);
    const order = (await this.api(createOrder, "POST", "/api/v1/orders", { accountId })).body as {
      id: string;
    };
    for (const line of [
      { productId: "gateway-hub", qty: 12, termMonths: 0 },
      { productId: "tidewell-vault", qty: 4, termMonths: 24 },
    ]) {
      const r = await this.api(addOrderLine, "POST", `/api/v1/orders/${order.id}/lines`, line, {
        id: order.id,
      });
      if (r.status >= 300) throw new Error(`adding a line failed: ${JSON.stringify(r.body)}`);
    }
    const full = (
      await this.api(getOrder, "GET", `/api/v1/orders/${order.id}`, undefined, { id: order.id })
    ).body as { id: string; lines: unknown[] };
    return { id: full.id, lineCount: full.lines.length };
  }

  async task(title: string): Promise<void> {
    const r = await this.api(createTask, "POST", "/api/v1/tasks", { title });
    if (r.status >= 300) throw new Error(`creating a task failed: ${JSON.stringify(r.body)}`);
  }

  /** Every live record in the session, keyed like the export file (orders, contracts...). */
  async snapshot(): Promise<Record<string, { id: string; updatedAt?: string }[]>> {
    type Records = Record<string, { id: string; updatedAt?: string }[]>;
    return (await this.api<{ records: Records }>(exportEndpoint, "GET", "/api/v1/export")).body
      .records;
  }

  async turn(message: string, context?: PageContext): Promise<TurnResult> {
    const res = await chatPost(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers: {
          cookie: this.cookie,
          "content-type": "application/json",
          "x-vercel-forwarded-for": nextIp(),
        },
        body: JSON.stringify({ message, ...(context ? { context } : {}) }),
      }),
    );
    const raw = await res.text();
    if (!res.ok) {
      let code = "unknown";
      try {
        code = (JSON.parse(raw) as { error: { code: string } }).error.code;
      } catch {
        // not JSON
      }
      return { status: res.status, tools: [], pending: [], refused: [], text: "", error: code };
    }
    const chunks: Chunk[] = raw
      .split("\n")
      .filter((l) => l.startsWith("data: ") && !l.includes("[DONE]"))
      .map((l) => JSON.parse(l.slice(6)) as Chunk);
    // A provider failure (its rate limits, say) arrives as an error chunk with the user-facing text.
    const streamError = chunks.find((c) => c.type === "error")?.errorText as string | undefined;
    const aborted = chunks.some((c) => c.type === "abort");
    const limit = (
      chunks.find((c) => c.type === "data-limit")?.data as { kind?: string } | undefined
    )?.kind;
    const outputs = chunks
      .filter((c) => c.type === "tool-output-available")
      .map((c) => ({ id: c.toolCallId as string, out: c.output as ToolOut | undefined }));
    const names = new Map(
      chunks
        .filter((c) => c.type === "tool-input-available")
        .map((c) => [c.toolCallId as string, c.toolName as string]),
    );
    return {
      status: res.status,
      tools: chunks
        .filter((c) => c.type === "tool-input-available")
        .map((c) => c.toolName as string),
      pending: outputs.flatMap(({ out }) => (out?.pending?.kind ? [String(out.pending.kind)] : [])),
      refused: outputs.flatMap(({ id, out }) =>
        out?.ok === false ? [`${names.get(id) ?? "tool"}:${out.error?.code ?? "error"}`] : [],
      ),
      text: chunks
        .filter((c) => c.type === "text-delta")
        .map((c) => c.delta as string)
        .join(""),
      ...(streamError ? { error: streamError } : {}),
      ...(limit ? { limit } : {}),
      ...(aborted ? { aborted } : {}),
    };
  }
}

export const orderPage = (id: string): PageContext => ({
  route: `/quote-to-cash/orders/${id}`,
  recordType: "order",
  recordId: id,
});

export const contractPage = (id: string): PageContext => ({
  route: `/quote-to-cash/contracts/${id}`,
  recordType: "contract",
  recordId: id,
});
