import { describe, expect, it } from "vitest";
import { createMockChatModel } from "@/lib/chat/mock-model";
import { numberInQuote, numbersIn, verify, wordNumbersIn } from "@/lib/dealdesk/evidence";
import { ExtractionFailed, extractDealRequest, outputModeFor } from "@/lib/dealdesk/extract";
import { mockExtract } from "@/lib/dealdesk/mock-extract";
import { sanitizePaste, WIRE_JSON_SCHEMA, wireSchema, type Wire } from "@/lib/dealdesk/request";
import { MESSY_EMAIL } from "../helpers/dealdesk";

const run = (email: string) =>
  extractDealRequest({ model: createMockChatModel(), modelId: "test-model", email });

describe("deal desk extraction", () => {
  it("uses strict schema output only where the provider enforces it", () => {
    expect(outputModeFor("openai/gpt-oss-120b")).toBe("json_schema_strict");
    expect(outputModeFor("openai/gpt-oss-20b")).toBe("json_schema_strict");
    expect(outputModeFor("qwen/qwen3.6-27b")).toBe("json_object");
    expect(outputModeFor("anything-else")).toBe("json_object");
  });

  it("reads a messy forwarded email into a verified request", async () => {
    const r = await run(MESSY_EMAIL);
    expect(r.repaired).toBe(false);
    const { request, dropped } = verify(r.wire, MESSY_EMAIL);
    expect(dropped).toEqual([]);
    expect(request.account).toEqual({
      name: "Halden Freight GmbH",
      industry: "Logistics",
      customerType: "existing",
      currencyHint: "EUR",
    });
    expect(request.lines).toEqual([
      {
        productHint: "token blocks of the AI platform",
        qty: 600,
        termMonths: 36,
        optionHints: ["Enterprise", "Balanced", "Zero data retention"],
      },
      { productHint: "assistant seats", qty: 120, termMonths: 12, optionHints: [] },
    ]);
    expect(request.discountAsk).toEqual({ kind: "percent", percent: 15 });
    expect(request.startDate).toBe("2027-01-01");
    expect(request.paymentTermsAsk).toEqual({ days: 90 });
    expect(request.nonStandardAsks.map((n) => n.category)).toEqual(["most_favored_customer"]);
    // Every kept field has a quote that is in the email.
    for (const q of Object.values(request.evidence)) expect(MESSY_EMAIL).toContain(q);
  });

  it("drops invented fields instead of trusting them", async () => {
    const email = `${MESSY_EMAIL}\n[[fabricate]]`;
    const { request, dropped } = verify((await run(email)).wire, email);
    expect(request.account.name).toBeUndefined();
    expect(request.lines.map((l) => l.productHint)).not.toContain("Ashgrove Assistant Seat");
    expect(dropped).toEqual(
      expect.arrayContaining([
        { field: "account.name", reason: "quote_not_in_email" },
        { field: "lines.2.productHint", reason: "quote_not_in_email" },
      ]),
    );
    expect(request.missing).toContain("Customer name");
  });

  it("repairs one invalid answer, and gives up after a second", async () => {
    const once = await run(`${MESSY_EMAIL}\n[[bad-json]]`);
    expect(once.repaired).toBe(true);
    expect(once.wire.lines).toHaveLength(2);
    await expect(run(`${MESSY_EMAIL}\n[[bad-json-twice]]`)).rejects.toBeInstanceOf(
      ExtractionFailed,
    );
  });

  it("drops a number that is not in its own quote, and a model-computed total", () => {
    const email =
      "Company: Kestrel Labs\n- 50 assistant seats, 12 months\nTotal must come in at $9,000.";
    const wire: Wire = mockExtract(email);
    wire.lines[0]!.qty = { value: 500, quote: "50 assistant seats" };
    wire.discountAsk = {
      kind: "target_total",
      percent: null,
      amount: 8_100,
      currency: "USD",
      product: null,
      quote: "Total must come in at $9,000",
    };
    const { request, dropped } = verify(wire, email);
    expect(request.lines[0]!.qty).toBeUndefined();
    expect(request.discountAsk).toEqual({ kind: "none" });
    expect(dropped).toEqual(
      expect.arrayContaining([
        { field: "lines.0.qty", reason: "value_not_in_quote" },
        { field: "discountAsk", reason: "value_not_in_quote" },
      ]),
    );
  });

  it("keeps a customer's target total in minor units of its currency", () => {
    const email =
      "Company: Kestrel Labs\n- 50 assistant seats, 12 months\nTotal must come in at ¥1,200,000 all in.";
    const { request } = verify(mockExtract(email), email);
    expect(request.discountAsk).toEqual({
      kind: "target_total",
      targetTotal: { currency: "JPY", amountMinor: 1_200_000 },
    });
    const usd =
      "Company: Kestrel Labs\n- 50 assistant seats, 12 months\nOur budget is $9.5k total.";
    expect(verify(mockExtract(usd), usd).request.discountAsk).toEqual({
      kind: "target_total",
      targetTotal: { currency: "USD", amountMinor: 950_000 },
    });
  });

  it("refuses a quote over 80 characters", () => {
    const long = "x".repeat(81);
    const email = `Company: ${long}`;
    const wire = mockExtract(email);
    wire.account.name = { value: long, quote: `Company: ${long}` };
    const { dropped } = verify(wire, email);
    expect(dropped).toContainEqual({ field: "account.name", reason: "quote_too_long" });
  });

  it("reads numbers the way people write them", () => {
    expect(numbersIn("1,200 seats and 90k and 1.5 million")).toEqual(
      expect.arrayContaining([1200, 90, 90_000, 1.5, 1_500_000]),
    );
    expect(numberInQuote(36, "a 3-year term", { months: true })).toBe(true);
    expect(numberInQuote(36, "3 seats")).toBe(false);
    expect(numberInQuote(1200, "1 200 seats")).toBe(true);
  });

  it("reads numbers and terms written in words", () => {
    expect(wordNumbersIn("twenty-four months for two hundred and fifty seats")).toEqual(
      expect.arrayContaining([24, 250]),
    );
    expect(wordNumbersIn("one thousand two hundred users, three dozen kiosks")).toEqual(
      expect.arrayContaining([1200, 36]),
    );
    // Single words still count on their own, as before.
    expect(wordNumbersIn("seventeen seats")).toEqual([17, 17]);
    expect(wordNumbersIn("someone gave money to a canine")).toEqual([]);

    const term = (n: number, quote: string) => numberInQuote(n, quote, { months: true });
    expect(term(12, "we would like it for a year")).toBe(true);
    expect(term(12, "a one-year subscription")).toBe(true);
    expect(term(12, "a year-long pilot")).toBe(true);
    expect(term(18, "for a year and a half")).toBe(true);
    expect(term(18, "eighteen months")).toBe(true);
    expect(term(6, "just for half a year")).toBe(true);
    expect(term(36, "three years")).toBe(true);
    expect(term(24, "a twenty-four month commitment")).toBe(true);
    expect(numberInQuote(250, "two hundred fifty seats")).toBe(true);
    // A bare "a year" is a price rate, not a term; nothing else is read into a term.
    expect(term(12, "$50 a year per seat")).toBe(false);
    expect(term(6, "for a year")).toBe(false);
    expect(term(24, "for a year")).toBe(false);
    expect(numberInQuote(12, "for a year")).toBe(false);
  });

  it("strips control and invisible characters from a paste", () => {
    expect(sanitizePaste("a\u0000b\r\nc​d‮e\tf")).toBe("ab\ncde\tf");
  });

  // Live smoke 2026-12-10: a strict provider rejected whole answers where the model wrote
  // { value: null, quote: null } for a field the email did not have.
  it("takes a field with no value or no quote as absent, instead of failing the whole answer", () => {
    const base = mockExtract(MESSY_EMAIL);
    const wire = wireSchema.parse({
      ...base,
      account: {
        ...base.account,
        industry: { value: null, quote: null },
        currency: { value: "EUR", quote: null },
      },
      startDate: { value: "2027-01-01", quote: null },
      lines: [{ ...base.lines[0]!, options: [{ value: "Enterprise", quote: null }] }],
      nonStandardAsks: [{ category: "other", text: "a ride", quote: null }],
    });
    expect(wire.account.industry).toBeNull();
    expect(wire.account.currency).toBeNull();
    expect(wire.startDate).toBeNull();
    expect(wire.lines[0]!.options).toEqual([]);
    expect(wire.nonStandardAsks).toEqual([]);
    expect(wire.account.name).toEqual(base.account.name);

    // The schema sent to the provider allows the same nulls, so a strict mode accepts the answer.
    type Field = { properties: { value: { type: string[]; enum?: unknown[] }; quote: unknown } };
    const account = WIRE_JSON_SCHEMA.properties.account.properties;
    const industry = account.industry.anyOf[0] as Field;
    expect(industry.properties.quote).toEqual({ type: ["string", "null"] });
    expect(industry.properties.value).toEqual({ type: ["string", "null"] });
    const customerType = account.customerType.anyOf[0] as Field;
    expect(customerType.properties.value.enum).toContain(null);
  });
});
