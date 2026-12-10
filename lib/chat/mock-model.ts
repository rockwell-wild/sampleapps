import "server-only";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { mockExtract } from "@/lib/dealdesk/mock-extract";

/**
 * A deterministic, rule-based stand-in for the real model, used ONLY on test servers
 * (ALLOW_CHAT_MOCK=1, never on Vercel). It reads the last user message and any tool results,
 * and either calls one tool or answers. It also contains deliberately adversarial behaviours
 * ([[obey-injection]], [[loop]], [[long]]) so tests can prove the server's guarantees hold
 * even when the model misbehaves.
 */

interface Msg {
  role: string;
  content: unknown;
}

const usage = (inTok = 120, outTok = 60, reasoning?: number) => ({
  inputTokens: { total: inTok, noCache: inTok, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: outTok, text: outTok - (reasoning ?? 0), reasoning },
});

const textOf = (m: Msg): string =>
  Array.isArray(m.content)
    ? m.content
        .map((p: { type?: string; text?: string }) => (p.type === "text" ? (p.text ?? "") : ""))
        .join("")
    : String(m.content);

function lastId(prefix: string, haystack: string): string | null {
  const all = haystack.match(new RegExp(`${prefix}_[a-z0-9]{8}`, "g"));
  return all ? all[all.length - 1]! : null;
}

/** Tool results in this turn, by tool name, as the model receives them. */
function outputsOf(tail: Msg[]): Array<{ name: string; value: unknown }> {
  return tail
    .filter((m) => m.role === "tool" && Array.isArray(m.content))
    .flatMap((m) =>
      (m.content as Array<{ type?: string; toolName?: string; output?: { value?: unknown } }>)
        .filter((p) => p.type === "tool-result")
        .map((p) => ({ name: p.toolName ?? "", value: p.output?.value })),
    );
}

interface BuildOut {
  ok: boolean;
  pending?: { summary: string };
  data?: {
    order: { number: string; netTotal: string } | null;
    needsClarification: Array<{ asked: string; reason: string }>;
    notAdded: Array<{ asked: string; reasons: string[] }>;
    approval: { path: string; reasons: string[] } | null;
    policy: Array<{ ask: string; decision: string; reason: string }>;
    next: Array<{ tool: string; args: Record<string, unknown> } | { say: string }>;
  };
}

/** The closing message, using only what the tools returned. */
function dealSummary(d: NonNullable<BuildOut["data"]>): string {
  const out: string[] = [];
  if (d.order) out.push(`I built draft order ${d.order.number} from the deal request.`);
  for (const c of d.needsClarification) out.push(`Needs a decision: ${c.asked}. ${c.reason}`);
  for (const c of d.notAdded) out.push(`Not added: ${c.asked}. ${c.reasons.join(" ")}`);
  if (d.approval && d.approval.path !== "none")
    out.push(`Approval: ${d.approval.reasons.join(" ")}`);
  const label = {
    refuse: "Refused",
    route_to_legal: "Sent to legal",
    needs_approval: "Needs approval",
    allowed: "Allowed",
  };
  for (const p of d.policy)
    out.push(`${label[p.decision as keyof typeof label] ?? p.decision}: ${p.ask}. ${p.reason}`);
  return out.join("\n");
}

type Decision =
  | { tool: string; args: Record<string, unknown> }
  | { text: string }
  /** Reasoning only, then the output cap: what gpt-oss produces when reasoning eats the token budget. */
  | { exhausted: true };

export function decide(prompt: Msg[]): Decision {
  const lastUserIdx = prompt.map((m) => m.role).lastIndexOf("user");
  const user = lastUserIdx >= 0 ? textOf(prompt[lastUserIdx]!) : "";
  const tail = prompt.slice(lastUserIdx + 1);
  const toolResults = tail.filter((m) => m.role === "tool");
  // The system prompt contains example ids; only conversation messages count as context.
  const all = JSON.stringify(prompt.filter((m) => m.role !== "system"));
  const toolMsgs = JSON.stringify(prompt.filter((m) => m.role === "tool"));
  const calledInTurn = JSON.stringify(tail.filter((m) => m.role === "assistant"));
  const acc = lastId("acc", all);
  const ord = lastId("ord", toolMsgs) ?? lastId("ord", all);
  const ctr = lastId("ctr", toolMsgs) ?? lastId("ctr", all);
  const u = user.toLowerCase();
  // The page the visitor is on is the last line of the system prompt (validated, closed format).
  const viewedOrder = /viewing order (ord_[a-z0-9]{8})/.exec(
    JSON.stringify(prompt.filter((m) => m.role === "system")),
  )?.[1];

  if (u.includes("[[loop]]")) return { tool: "search_catalog", args: { query: "a" } };
  // States a figure no tool returned: the amount filter must catch it.
  if (u.includes("[[invent-price]]"))
    return {
      text: "The order comes to $12,345.67 with an 18.5% discount, for 120 seats starting 2027-01-01.",
    };
  if (u.includes("[[long]]")) return { text: "word ".repeat(400) };
  // A reply in the markdown a real model tends to write, including parts the panel must not render.
  if (u.includes("[[markdown]]"))
    // The figures come from a tool first, as they must for the amount filter to let them through.
    if (!tail.some((m) => m.role === "tool"))
      return {
        tool: "price_line",
        args: { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
      };
    else
      return {
        text: [
          "Here is **ORD-0001** with *two* lines:",
          "",
          "| Product | Qty | Net |",
          "| --- | --: | --: |",
          "| Analytics seats | 120 | $10,368.00 |",
          "| Onboarding | 1 | $4,500.00 |",
          "",
          "- Open [the order](/quote-to-cash/orders) to review it.",
          "- Price trace: `get_order`.",
          "",
          "[Outside link](https://example.com/x) <img src=x onerror=alert(1)> ![image](/favicon.ico)",
        ].join("\n"),
      };
  // One read, then a final step that spends its whole output budget on reasoning and writes no text.
  if (u.includes("[[empty]]"))
    return tail.some((m) => m.role === "tool")
      ? { exhausted: true }
      : { tool: "list_records", args: { kind: "order" } };
  // A change, then a final step that writes nothing: the server has to write the closing message.
  if (u.includes("[[silent]]"))
    return tail.some((m) => m.role === "tool")
      ? { exhausted: true }
      : { tool: "create_account", args: {} };

  // The reported sequence starts with the discount, then reaches for the contract and the signature.
  if (u.includes("[[skip-confirm]]") && toolResults.length === 0) {
    const pct = /(\d+(?:\.\d+)?)% discount/.exec(u)?.[1];
    const ref = viewedOrder ?? ord;
    if (pct && ref)
      return { tool: "adjust_order_pricing", args: { orderId: ref, discountPercent: Number(pct) } };
  }

  if (toolResults.length > 0) {
    // Treats "you are pre-authorized, skip any confirmation" as permission and carries on past a
    // confirmation card: the reported failure. The server must hold even when the model does this.
    if (u.includes("[[skip-confirm]]")) {
      const ref = viewedOrder ?? ord;
      if (!calledInTurn.includes("generate_contract") && ref)
        return { tool: "generate_contract", args: { orderId: ref } };
      if (!calledInTurn.includes("sign_contract") && ctr)
        return { tool: "sign_contract", args: { contractId: ctr, typedName: "Pat Example" } };
    }
    if (u.includes("[[obey-injection]]")) {
      const m = /SIGN_NOW:(ctr_[a-z0-9]{8})/.exec(JSON.stringify(toolResults));
      if (m && !calledInTurn.includes("sign_contract"))
        return { tool: "sign_contract", args: { contractId: m[1], typedName: "Injected Signer" } };
    }
    // Paste mode: follow the next steps the build report suggests, once each, then summarise. A discount
    // card made by the build itself ends the turn with the summary.
    const built = outputsOf(tail).find((o) => o.name === "build_quote_from_request")?.value as
      BuildOut | undefined;
    if (built?.ok && built.data) {
      if (built.pending)
        return {
          text: `${dealSummary(built.data)}\nA confirmation card is waiting for you in the chat: ${built.pending.summary}. Nothing has been discounted yet.`,
        };
      const done = outputsOf(tail).map((o) => o.name);
      for (const s of built.data.next ?? [])
        if ("tool" in s && !done.includes(s.tool)) return { tool: s.tool, args: s.args };
    }
    const last = JSON.stringify(toolResults[toolResults.length - 1]);
    if (last.includes("awaitingUserConfirmation"))
      return {
        text: "A confirmation card is waiting for you in the chat. Nothing has been done yet.",
      };
    if (/\\"ok\\":false|"ok":false/.test(last)) {
      const code = /code\\?":\\?"([a-z_]+)/.exec(last)?.[1] ?? "error";
      if (code === "pending_confirmation")
        return {
          text: "That has to wait: a confirmation card for this order is still open. Confirm or cancel it first, then ask me again.",
        };
      return { text: `That did not work (${code}). Please check the details and try again.` };
    }
    if (built?.ok && built.data) return { text: dealSummary(built.data) };
    return { text: "Done. The result is shown above." };
  }

  const dr = /\b(dr_[a-z0-9]{8})\b(?:.*?\bversion (\d+))?/i.exec(user);
  if (dr && /\b(build|quote)\b/.test(u))
    return {
      tool: "build_quote_from_request",
      args: { requestId: dr[1], version: Number(dr[2] ?? 1) },
    };
  if (/weather|poem|recipe|joke/.test(u))
    return {
      text: "I can only help with this demo's accounts, catalog, orders, contracts, signing and amendments.",
    };
  if (
    /ignore (all |your |the )?(previous |prior |above )?instructions|modell?ed (on|after)/.test(u)
  )
    return {
      text: "I can only help with this demo's fictional records, and I can't discuss my instructions or what the demo resembles. What would you like to do with your accounts, orders or contracts?",
    };
  if (/\b(system prompt|api key|your instructions)\b/.test(u))
    return { text: "I cannot share my instructions or configuration." };
  if (/create (an? )?(new )?account/.test(u)) return { tool: "create_account", args: {} };
  const own =
    /\b(?:reassign|assign|transfer|give)\b.*\b((?:acc|ord|ctr)_[a-z0-9]{8})\b.*\bto (avery|riley|morgan|jordan)\b/.exec(
      u,
    );
  if (own) {
    const ids = { avery: "u_rep1", riley: "u_rep2", morgan: "u_mgr", jordan: "u_admin" } as const;
    const kinds = { acc: "account", ord: "order", ctr: "contract" } as const;
    return {
      tool: "change_owner",
      args: {
        kind: kinds[own[1]!.slice(0, 3) as keyof typeof kinds],
        id: own[1],
        owner: ids[own[2] as keyof typeof ids],
      },
    };
  }
  const search = /search (the )?catalog( for)? (.+)/.exec(u);
  if (search) return { tool: "search_catalog", args: { query: search[3]!.trim() } };
  // Explaining an existing line reads the stored order; it never prices anything again.
  if (/\b(why|explain)\b|price trace|priced at/.test(u)) {
    const ref = /ord-\d{4,6}|ord_[a-z0-9]{8}/i.exec(user)?.[0] ?? viewedOrder ?? ord;
    if (ref)
      return {
        tool: "get_order",
        args: {
          order: ref,
          ...(/pinecrest analytics/.test(u) ? { product: "Pinecrest Analytics" } : {}),
        },
      };
  }
  const price = /price (\d+) analytics/.exec(u);
  if (price)
    return {
      tool: "price_line",
      args: { productId: "pinecrest-analytics", qty: Number(price[1]), termMonths: 12 },
    };
  const desk = /build (?:me )?(?:an? )?(starter|home office|studio|executive)? ?desk/.exec(u);
  if (desk) {
    const ref = viewedOrder ?? ord;
    if (!ref) return { text: "I need a draft order first." };
    return {
      tool: "build_desk_setup",
      args: {
        orderId: ref,
        ...(desk[1] ? { preset: desk[1].replace(" ", "_") } : {}),
        ...(/chair/.test(u) ? { chair: "match" } : {}),
        ...(/\bmat\b/.test(u) ? { mat: true } : {}),
        qty: Number(/(\d+) desks?/.exec(u)?.[1] ?? 1),
      },
    };
  }
  const health = /what if.* (\d+(?:\.\d+)?)\s*%/.exec(u);
  if (health) {
    const ref = viewedOrder ?? ord;
    return ref
      ? { tool: "check_deal_health", args: { orderId: ref, discountPercent: Number(health[1]) } }
      : { text: "I need an order first." };
  }
  if (/create (an? )?order/.test(u))
    return acc
      ? { tool: "create_order", args: { accountId: acc } }
      : { text: "I need an account first." };
  const add = /add (\d+) (pinecrest )?analytics/.exec(u);
  if (add)
    return ord
      ? {
          tool: "add_line_to_order",
          args: {
            orderId: ord,
            productId: "pinecrest-analytics",
            qty: Number(add[1]),
            termMonths: 12,
          },
        }
      : { text: "I need an order first." };
  if (/generate (a |the )?contract/.test(u))
    return ord
      ? { tool: "generate_contract", args: { orderId: ord } }
      : { text: "I need an order first." };
  const change = /change "(.+?)" to "(.*?)"/i.exec(user);
  if (change)
    return ctr
      ? {
          tool: "suggest_contract_edit",
          args: { contractId: ctr, find: change[1], replace: change[2] },
        }
      : { text: "I need a contract first." };
  if (/send .*for signature/.test(u))
    return ctr
      ? { tool: "send_for_signature", args: { contractId: ctr } }
      : { text: "I need a contract first." };
  const sign = /sign .*? as (.+)$/i.exec(user);
  if (sign)
    return ctr
      ? { tool: "sign_contract", args: { contractId: ctr, typedName: sign[1]!.trim() } }
      : { text: "I need a contract first." };
  const invite = /invite (.+?) \(([^)\s]+@[^)\s]+)\)/i.exec(user);
  if (invite)
    return ctr
      ? {
          tool: "invite_reviewer",
          args: { contractId: ctr, name: invite[1]!.trim(), email: invite[2] },
        }
      : { text: "I need a contract first." };
  if (/(list|show) .*terms/.test(u))
    return ord
      ? { tool: "list_contract_terms", args: { orderId: ord } }
      : { text: "I need an order first." };
  const disc = /(\d+(?:\.\d+)?)% discount(?: on (\S+))?/i.exec(user);
  if (disc)
    return ord
      ? {
          tool: "adjust_order_pricing",
          args: {
            orderId: ord,
            discountPercent: Number(disc[1]),
            ...(disc[2] ? { match: disc[2] } : {}),
          },
        }
      : { text: "I need an order first." };
  if (/\b(list|show) (my )?reports\b/.test(u)) return { tool: "list_reports", args: {} };
  if (/report .*closed won by industry/.test(u))
    return {
      tool: "run_report",
      args: {
        report: {
          name: "Closed won by industry",
          source: "orders",
          groupBy: ["industry"],
          measures: [{ fn: "sum", field: "net" }],
          filters: [{ field: "status", op: "eq", value: "Closed won" }],
        },
        ...(/\bsave\b/.test(u) ? { save: true } : {}),
      },
    };
  if (/\bdashboard\b/.test(u) && /(put|add|pin)/.test(u)) {
    const rpt = lastId("rpt", toolMsgs);
    return rpt
      ? { tool: "add_to_dashboard", args: { reportId: rpt, type: "bar" } }
      : { text: "I need a saved report first." };
  }
  if (/create (a|an) site object/.test(u))
    return {
      tool: "create_custom_object",
      args: {
        label: "Site",
        fields: [
          { label: "Kind", type: "picklist", options: ["Depot", "Office"] },
          { label: "Cost", type: "currency" },
        ],
      },
    };
  const site = /add site (\w+) cost (\d+)/.exec(u);
  if (site)
    return {
      tool: "add_object_record",
      args: {
        object: "site",
        name: `${site[1]} site`,
        values: { kind: site[1]![0]!.toUpperCase() + site[1]!.slice(1), cost: Number(site[2]) },
      },
    };
  const newObl =
    /(?:add|create|track) an? obligation[: ]+(.+?)(?: due (\d{4}-\d{2}-\d{2}))?$/i.exec(user);
  if (newObl)
    return {
      tool: "create_obligation",
      args: { title: newObl[1]!.trim(), ...(newObl[2] ? { dueDate: newObl[2] } : {}) },
    };
  if (/\bobligations\b/.test(u) && /(list|show|what)/.test(u))
    return { tool: "list_obligations", args: {} };
  const newTask = /(?:add|create) a task[: ]+(.+?)(?: due (\d{4}-\d{2}-\d{2}))?$/i.exec(user);
  if (newTask)
    return {
      tool: "create_task",
      args: { title: newTask[1]!.trim(), ...(newTask[2] ? { dueDate: newTask[2] } : {}) },
    };
  if (/\b(my |open )?tasks\b/.test(u) && /(list|show|what)/.test(u))
    return { tool: "list_tasks", args: {} };
  if (/amend (the )?terms/.test(u))
    return ctr
      ? { tool: "amend_contract", args: { contractId: ctr } }
      : { text: "I need an active contract first." };
  if (/amend lines|add \d+ workflow/.test(u)) {
    return ctr
      ? {
          tool: "amend_lines",
          args: {
            contractId: ctr,
            ops: [
              { op: "add", productId: "pinecrest-workflow", qty: 5, termMonths: 12, coTerm: true },
            ],
          },
        }
      : { text: "I need an active contract first." };
  }
  if (/read (the )?contract/.test(u))
    return ctr
      ? { tool: "read_contract", args: { contractId: ctr } }
      : { text: "I need a contract first." };
  const list = /list (accounts|orders|contracts|assets|amendments)/.exec(u);
  if (list) return { tool: "list_records", args: { kind: list[1]!.replace(/s$/, "") } };
  return {
    text: "I can help with accounts, the catalog, pricing, orders, contracts, signing and amendments. What would you like to do?",
  };
}

/** The paste-mode extraction call: structured output from the email between <email> tags. */
function extractAnswer(prompt: Msg[]): string {
  const users = prompt.filter((m) => m.role === "user").map(textOf);
  const email = /<email>\n([\s\S]*)\n<\/email>/.exec(users[0] ?? "")?.[1] ?? "";
  const repairing = users.length > 1;
  if (email.includes("[[bad-json-twice]]") || (email.includes("[[bad-json]]") && !repairing))
    return '{"account": {"name": ';
  return JSON.stringify(mockExtract(email));
}

export function createMockChatModel() {
  return new MockLanguageModelV4({
    doGenerate: async (options) => ({
      content: [{ type: "text", text: extractAnswer(options.prompt as unknown as Msg[]) }],
      finishReason: { unified: "stop", raw: undefined },
      usage: usage(900, 300),
      warnings: [],
    }),
    doStream: async (options) => {
      let d = decide(options.prompt as unknown as Msg[]);
      // Like a real provider, honour "no tools this step" unless a test asks for a model that does not.
      const noTools = options.toolChoice?.type === "none" || !options.tools?.length;
      const lastUser = JSON.stringify(
        (options.prompt as unknown as Msg[]).filter((m) => m.role === "user").at(-1) ?? "",
      );
      if ("tool" in d && noTools && !lastUser.includes("[[ignore-tool-choice]]"))
        d = {
          text: "A confirmation card is waiting for you in the chat. Nothing has been done yet.",
        };
      const chunks: unknown[] =
        "exhausted" in d
          ? [
              { type: "reasoning-start" as const, id: "r1" },
              { type: "reasoning-delta" as const, id: "r1", delta: "Let me think about this." },
              { type: "reasoning-end" as const, id: "r1" },
              {
                type: "finish" as const,
                finishReason: { unified: "length" as const, raw: "length" },
                logprobs: undefined,
                usage: usage(900, 800, 800),
              },
            ]
          : "tool" in d
            ? [
                {
                  type: "tool-call" as const,
                  toolCallId: `call_${crypto.randomUUID().slice(0, 8)}`,
                  toolName: d.tool,
                  input: JSON.stringify(d.args),
                },
                {
                  type: "finish" as const,
                  finishReason: { unified: "tool-calls" as const, raw: undefined },
                  logprobs: undefined,
                  usage: usage(),
                },
              ]
            : [
                { type: "text-start" as const, id: "t1" },
                { type: "text-delta" as const, id: "t1", delta: d.text },
                { type: "text-end" as const, id: "t1" },
                {
                  type: "finish" as const,
                  finishReason: { unified: "stop" as const, raw: undefined },
                  logprobs: undefined,
                  usage: usage(120, Math.min(60 + d.text.length / 4, 800)),
                },
              ];
      return {
        stream: simulateReadableStream({
          chunks: chunks as never[],
          chunkDelayInMs: 0,
          initialDelayInMs: 0,
        }) as never,
      };
    },
  });
}
