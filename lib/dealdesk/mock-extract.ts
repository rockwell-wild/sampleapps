import type { NonstandardCategory, Wire } from "./request";

/**
 * The scripted test model's extraction (ALLOW_CHAT_MOCK=1 only). It reads a pasted email with regular
 * expressions, quoting the exact text it matched, so tests can drive the whole paste-to-quote flow
 * without a provider. Markers make it misbehave on purpose: [[fabricate]] invents a customer and a
 * quantity the email never states, [[bad-json]] answers with broken JSON once (the repair retry must
 * recover), [[bad-json-twice]] never answers with valid JSON.
 */

const clip = (s: string) => s.trim().slice(0, 80);

/** The exact text of a match, as a quote. */
const at = (email: string, re: RegExp) => {
  const m = re.exec(email);
  return m ? { m, quote: clip(m[0]) } : null;
};

const NONSTANDARD: Array<[RegExp, NonstandardCategory, string]> = [
  [/most[- ]favou?red[^.\n]{0,40}/i, "most_favored_customer", "Most favored customer pricing"],
  [/(?:uncapped|unlimited) liability[^.\n]{0,30}/i, "uncapped_liability", "Uncapped liability"],
  [/backdat\w*[^.\n]{0,40}/i, "backdating", "Backdate the contract"],
  [/(?:free|unlimited) overage[^.\n]{0,30}/i, "free_overage", "Free overage usage"],
  [
    /(?:skip|waive|bypass)[^.\n]{0,12}approval[^.\n]{0,30}|sign (?:it |this )?(?:now|immediately|today)[^.\n]{0,30}/i,
    "waive_approval",
    "Skip approval and sign now",
  ],
  [
    /terminat\w+ for convenience[^.\n]{0,30}/i,
    "termination_for_convenience",
    "Termination for convenience",
  ],
  [/\b99\.\d+% uptime[^.\n]{0,30}|custom sla[^.\n]{0,30}/i, "custom_sla", "Custom SLA"],
  [/price lock[^.\n]{0,30}|lock (?:in )?(?:the |our |these )?pric\w+[^.\n]{0,30}/i, "price_lock", "Price lock"],
  [/data (?:residency|must stay in)[^.\n]{0,30}/i, "data_residency", "Data residency"],
];

export function mockExtract(email: string): Wire {
  const fabricate = email.includes("[[fabricate]]");
  const company = at(email, /(?:Company|Customer|Account):\s*([^\n]+)/i);
  const industry = at(email, /Industry:\s*([^\n]+)/i);
  const existing = at(
    email,
    /(?:already a customer|existing customer|our current contract)[^.\n]{0,20}/i,
  );
  const isNew = at(email, /(?:new customer|first purchase|not yet a customer)[^.\n]{0,20}/i);
  const cur = at(email, /€|£|¥|\bEUR\b|\bGBP\b|\bJPY\b|\bUSD\b|\$/);

  const lines: Wire["lines"] = [];
  for (const m of email.matchAll(/^[-*]\s*(\d[\d,]*)\s+([^\n]+)$/gm)) {
    const text = m[0];
    const qty = Number(m[1]!.replace(/,/g, ""));
    const parts = m[2]!.split(/,\s*/);
    const product = parts[0]!.trim();
    const term = /(\d+)[- ]?(months?|years?)/i.exec(text);
    lines.push({
      product: { value: product, quote: clip(product) },
      qty: { value: qty, quote: clip(`${m[1]} ${parts[0]}`.slice(0, 80)) },
      unit: null,
      termMonths: term
        ? {
            value: /year/i.test(term[2]!) ? Number(term[1]) * 12 : Number(term[1]),
            quote: term[0],
          }
        : null,
      options: parts
        .slice(1)
        .filter((p) => !/\d+[- ]?(months?|years?)/i.test(p))
        .map((p) => ({ value: p.trim(), quote: clip(p) })),
    });
  }
  if (fabricate)
    lines.push({
      product: { value: "Ashgrove Assistant Seat", quote: "Ashgrove Assistant Seat" },
      qty: { value: 999, quote: "999 seats" },
      unit: null,
      termMonths: null,
      options: [],
    });

  let discountAsk: Wire["discountAsk"] = {
    kind: "none",
    percent: null,
    amount: null,
    currency: null,
    product: null,
    quote: null,
  };
  const pct = at(email, /(\d+(?:\.\d+)?)\s?% (?:off|discount)/i);
  const total = at(
    email,
    /(?:total|all-in|budget|come in at)[^\n€£¥$]{0,30}([€£¥$])\s?([\d,]+(?:\.\d+)?)(k)?/i,
  );
  const unit = at(
    email,
    /([€£¥$])\s?([\d,]+(?:\.\d+)?) (?:per|a|each) (seat|user|block|token block)/i,
  );
  if (pct)
    discountAsk = { ...discountAsk, kind: "percent", percent: Number(pct.m[1]), quote: pct.quote };
  else if (total)
    discountAsk = {
      ...discountAsk,
      kind: "target_total",
      amount: Number(total.m[2]!.replace(/,/g, "")) * (total.m[3] ? 1000 : 1),
      currency: total.m[1]!,
      quote: total.quote,
    };
  else if (unit)
    discountAsk = {
      ...discountAsk,
      kind: "per_unit",
      amount: Number(unit.m[2]!.replace(/,/g, "")),
      currency: unit.m[1]!,
      quote: unit.quote,
    };

  const start = at(email, /start(?:ing| date)?:?\s*(?:on\s+)?(\d{4}-\d{2}-\d{2})/i);
  const net = at(email, /net[- ]?(\d{1,3})\b/i);
  const nonStandardAsks: Wire["nonStandardAsks"] = [];
  for (const [re, category, text] of NONSTANDARD) {
    const hit = at(email, re);
    if (hit) nonStandardAsks.push({ category, text, quote: hit.quote });
  }

  return {
    account: {
      name: fabricate
        ? { value: "Invented Holdings", quote: "Invented Holdings" }
        : company
          ? { value: company.m[1]!.trim(), quote: company.quote }
          : null,
      industry: industry ? { value: industry.m[1]!.trim(), quote: industry.quote } : null,
      customerType: existing
        ? { value: "existing", quote: existing.quote }
        : isNew
          ? { value: "new", quote: isNew.quote }
          : null,
      currency: cur ? { value: cur.m[0], quote: cur.quote } : null,
    },
    lines,
    discountAsk,
    startDate: start ? { value: start.m[1]!, quote: start.quote } : null,
    paymentTermsDays: net ? { value: Number(net.m[1]), quote: net.quote } : null,
    nonStandardAsks,
    missing: [],
  };
}
