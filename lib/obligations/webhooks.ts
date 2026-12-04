import "server-only";
import type { HandlerCtx } from "@/lib/api/endpoint";
import { newId } from "@/lib/data/records";
import { sessionSecret } from "@/lib/env";
import { SESSION_TTL_SECONDS } from "@/lib/session/sign";

/**
 * Outbound webhooks from flows. Two targets:
 *  - the demo inbox: delivered inside the app, no network call, always available.
 *  - an https URL on a host the operator allows with WEBHOOK_ALLOWED_HOSTS (comma separated).
 * An open "call any URL" action would let a visitor aim the server at internal addresses, so a URL
 * is refused unless its host is on that list. Redirects are never followed.
 */

export interface Delivery {
  id: string;
  at: string;
  flowName: string;
  /** "Demo inbox" or the host the request went to. */
  target: string;
  outcome: "delivered" | "failed";
  /** HTTP status of the receiver, absent for the inbox and for network failures. */
  httpStatus?: number;
  error?: string;
  signature: string;
  timestamp: string;
  body: string;
}

const MAX_DELIVERIES = 30;
const TIMEOUT_MS = 5000;
const key = (sid: string) => `s:${sid}:webhooks`;

export const allowedHosts = (): string[] =>
  (process.env.WEBHOOK_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

/** Throws a readable message when a URL may not be used as a webhook target. */
export function checkWebhookUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("The webhook URL is not a valid URL");
  }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:") throw new Error("Webhook URLs must use https");
  if (u.username || u.password) throw new Error("Webhook URLs cannot contain credentials");
  if (u.port) throw new Error("Webhook URLs cannot set a port");
  if (!allowedHosts().includes(host))
    throw new Error(
      allowedHosts().length
        ? `${host} is not an allowed webhook host. Allowed: ${allowedHosts().join(", ")}`
        : "This deployment allows no external webhook hosts. Use the demo inbox.",
    );
  return u;
}

/** HMAC-SHA256 over `${timestamp}.${body}`, so a receiver can check origin and reject replays. */
export async function signPayload(timestamp: string, body: string): Promise<string> {
  const secret = process.env.WEBHOOK_SECRET ?? sessionSecret() ?? "unsigned";
  const k = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`webhook-v1:${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`${timestamp}.${body}`));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function listDeliveries(ctx: HandlerCtx): Promise<Delivery[]> {
  const raw = await ctx.store.get(key(ctx.sid));
  return raw ? (JSON.parse(raw) as Delivery[]) : [];
}

async function record(ctx: HandlerCtx, d: Delivery): Promise<void> {
  const all = [d, ...(await listDeliveries(ctx))].slice(0, MAX_DELIVERIES);
  await ctx.store.set(key(ctx.sid), JSON.stringify(all), SESSION_TTL_SECONDS);
}

/** Sends one event. Never throws: the result line is what the flow's run log shows. */
export async function deliverWebhook(
  ctx: HandlerCtx,
  args: {
    url: string | null;
    flow: { id: string; name: string };
    event: string;
    data: Record<string, unknown>;
  },
): Promise<string> {
  const now = new Date().toISOString();
  const body = JSON.stringify({
    id: newId("evt"),
    type: args.event,
    createdAt: now,
    flow: args.flow,
    data: args.data,
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = await signPayload(timestamp, body);
  const base = { id: newId("whd"), at: now, flowName: args.flow.name, signature, timestamp, body };

  if (!args.url) {
    await record(ctx, { ...base, target: "Demo inbox", outcome: "delivered" });
    return "Webhook delivered to the demo inbox";
  }
  let u: URL;
  try {
    u = checkWebhookUrl(args.url);
  } catch (e) {
    const error = e instanceof Error ? e.message : "Refused";
    await record(ctx, { ...base, target: args.url.slice(0, 80), outcome: "failed", error });
    return `Webhook refused: ${error}`;
  }
  try {
    const res = await fetch(u, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        "content-type": "application/json",
        "user-agent": "sample-apps-webhooks/1",
        "x-webhook-timestamp": timestamp,
        "x-webhook-signature-256": `sha256=${signature}`,
      },
      body,
    });
    const ok = res.status >= 200 && res.status < 300;
    await record(ctx, {
      ...base,
      target: u.hostname,
      outcome: ok ? "delivered" : "failed",
      httpStatus: res.status,
    });
    return ok
      ? `Webhook delivered to ${u.hostname} (${res.status})`
      : `Webhook to ${u.hostname} failed (${res.status})`;
  } catch (e) {
    const error = e instanceof Error && e.name === "TimeoutError" ? "Timed out" : "Network error";
    await record(ctx, { ...base, target: u.hostname, outcome: "failed", error });
    return `Webhook to ${u.hostname} failed: ${error}`;
  }
}
