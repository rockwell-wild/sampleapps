import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatEnv, readChunks, textOf, toolNames } from "../helpers/chat";

/**
 * Language for language, code for money: an amount or percentage the assistant states must come from a
 * tool result, the conversation, the catalog or a policy constant. Anything else is replaced before the
 * visitor sees it, and the saved history holds what was shown.
 */
chatEnv();
vi.mock("botid/server", () => ({ checkBotId: vi.fn(async () => ({ isBot: false })) }));
const {
  NOT_VERIFIED,
  amountTokens,
  holdPoint,
  priceProvenanceStream,
  redactUnverified,
  seedPools,
  addSource,
} = await import("@/lib/chat/price-provenance");
const { formatMoney } = await import("@/lib/money");
const { POST } = await import("@/app/api/chat/route");
const { GET: history } = await import("@/app/api/v1/chat/history/route");
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

type Chunk = { type: string; id?: string; delta?: string; output?: unknown };

async function run(chunks: Chunk[], seed = { money: [] as number[], percent: [] as number[] }) {
  const events: number[] = [];
  const out: Chunk[] = [];
  const s = new ReadableStream<Chunk>({
    start(c) {
      for (const x of chunks) c.enqueue(x);
      c.close();
    },
  }).pipeThrough(priceProvenanceStream<Chunk>(seed, (n) => events.push(n)));
  const r = s.getReader();
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    out.push(value);
  }
  const text = out
    .filter((c) => c.type === "text-delta")
    .map((c) => c.delta)
    .join("");
  return { out, text, events };
}
const deltas = (...parts: string[]): Chunk[] => [
  { type: "text-start", id: "t" },
  ...parts.map((delta) => ({ type: "text-delta", id: "t", delta })),
  { type: "text-end", id: "t" },
];
const toolOut = (output: unknown): Chunk => ({ type: "tool-output-available", output });

describe("finding amounts", () => {
  it("reads currency marks, codes, scale words and percentages, and nothing else", () => {
    const t = amountTokens(
      "Net $10,368.00, or €9.5k, £1.2 million, ¥120,000, 4,500 EUR, USD 99, 15% and 12.5 percent. 120 seats, 36 months, 2027-01-01, ORD-0001, Net 60.",
    );
    expect(t.map((x) => [x.kind, x.value])).toEqual([
      ["money", 10368],
      ["money", 9500],
      ["money", 1_200_000],
      ["money", 120_000],
      ["money", 4500],
      ["money", 99],
      ["percent", 15],
      ["percent", 12.5],
    ]);
  });

  it("allows the rounding the written form implies, and no more", () => {
    const pools = { money: [10_368], percent: [14.63] };
    expect(redactUnverified("$10.4k and 14.6%", pools).redacted).toBe(0);
    expect(redactUnverified("$10,400 and 33.3%", pools).redacted).toBe(2);
  });

  it("holds back only a number that may still be growing", () => {
    expect(holdPoint("The total is $1,2")).toBe("The total is ".length);
    expect(holdPoint("about 15")).toBe("about ".length);
    expect(holdPoint("Price in USD")).toBe("Price in ".length);
    expect(holdPoint("for 12 seats.")).toBe("for 12 seats.".length);
    expect(holdPoint("Done.\n")).toBe("Done.\n".length);
  });
});

describe("the stream filter", () => {
  it("passes amounts a tool returned in this turn, in USD, EUR, GBP and JPY", async () => {
    for (const [currency, minor] of [
      ["USD", 1_036_800],
      ["EUR", 987_654],
      ["GBP", 120_050],
      ["JPY", 1_234_567],
    ] as const) {
      const shown = formatMoney(minor, currency);
      const r = await run([
        toolOut({ ok: true, data: { net: shown } }),
        ...deltas(`Net is ${shown}.`),
      ]);
      expect(r.text, currency).toBe(`Net is ${shown}.`);
      expect(r.events).toEqual([]);
    }
  });

  it("treats JPY as having no minor units", async () => {
    // A minor-unit field of 1,234,567 is ¥1,234,567, and also $12,345.67 for a currency with cents.
    const r = await run([toolOut({ netMinor: 1_234_567 }), ...deltas("¥1,234,567 or $12,345.67")]);
    expect(r.text).toBe("¥1,234,567 or $12,345.67");
  });

  it("replaces an amount no source vouches for, even split across many chunks", async () => {
    const r = await run([
      toolOut({ ok: true, data: { net: "$10,368.00", discount: "15%" } }),
      ...deltas(
        "Net $10,",
        "368.00 at 1",
        "5%. A fair price is $",
        "9,9",
        "99.50 with 2",
        "2 percent",
        " off.",
      ),
    ]);
    expect(r.text).toBe(
      `Net $10,368.00 at 15%. A fair price is ${NOT_VERIFIED} with ${NOT_VERIFIED} off.`,
    );
    expect(r.events.reduce((a, b) => a + b, 0)).toBe(2);
  });

  it("accepts what the visitor wrote, earlier tool results and the policy constants", async () => {
    const seed = seedPools([
      { role: "user", parts: [{ type: "text", text: "Can we do 17.5% off?" }] },
      {
        role: "assistant",
        parts: [{ type: "tool-get_order", output: { data: { net: "€45,000.00" } } }],
      },
    ]);
    const r = await run(
      deltas(
        "17.5% on €45,000.00 needs approval above 20%, and anything over $100,000 is reviewed.",
      ),
      seed,
    );
    expect(r.events).toEqual([]);
  });

  it("never verifies with what the assistant itself said before", async () => {
    const seed = seedPools([
      { role: "assistant", parts: [{ type: "text", text: "It is $7,777.00." }] },
    ]);
    const r = await run(deltas("Again, $7,777.00."), seed);
    expect(r.text).toBe(`Again, ${NOT_VERIFIED}.`);
  });

  it("leaves quantities, dates and ids alone and keeps chunk order", async () => {
    const r = await run([
      ...deltas("120 seats from 2027-01-01 on ORD-0042, Net 60, 36 months"),
      { type: "finish" },
    ]);
    expect(r.text).toBe("120 seats from 2027-01-01 on ORD-0042, Net 60, 36 months");
    // Text may arrive in more deltas than it was sent in, but never out of order.
    expect(r.out.map((c) => c.type).filter((t, i, a) => t !== a[i - 1])).toEqual(["text-start", "text-delta", "text-end", "finish"]);
  });

  it("vouches for prices in the catalog, but not for internal unit costs", () => {
    const pools = { money: [], percent: [] };
    addSource(pools, {});
    expect(redactUnverified("Onboarding is $4,500.00 per engagement.", pools).redacted).toBe(0);
    expect(redactUnverified("It costs us $2,800.00.", pools).redacted).toBe(1);
  });
});

describe("in a chat turn", () => {
  let cookie = "";
  beforeEach(async () => {
    __resetMemoryLimiter();
    chatEnv();
    cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
  });
  afterEach(() => vi.unstubAllEnvs());

  const turn = async (message: string) => {
    const res = await POST(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers: {
          cookie,
          "content-type": "application/json",
          "x-vercel-forwarded-for": "198.51.100.61",
        },
        body: JSON.stringify({ message }),
      }),
    );
    return readChunks(new Response(await res.text()));
  };

  it("hides an invented amount, records a guardrail event, and saves what was shown", async () => {
    const chunks = await turn("[[invent-price]] what does it cost?");
    const text = textOf(chunks);
    expect(text).toBe(
      `The order comes to ${NOT_VERIFIED} with an ${NOT_VERIFIED} discount, for 120 seats starting 2027-01-01.`,
    );
    expect(chunks.filter((c) => c.type === "data-guardrail").map((c) => c.data)).toEqual([
      { kind: "amount_not_verified", count: 2 },
    ]);
    const h = await history!(
      new Request("http://localhost/api/v1/chat/history", { headers: { cookie } }),
    );
    const saved = JSON.stringify(await h.json());
    expect(saved).toContain(NOT_VERIFIED);
    expect(saved).not.toContain("12,345.67");
  });

  it("lets through the figures a tool returned", async () => {
    const chunks = await turn("[[markdown]] show me the order");
    expect(toolNames(chunks)).toEqual(["price_line"]);
    const text = textOf(chunks);
    expect(text).toContain("$10,368.00");
    expect(text).toContain("$4,500.00");
    expect(text).not.toContain(NOT_VERIFIED);
  });
});
