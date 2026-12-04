import { describe, expect, it } from "vitest";
import { netsuiteSalesOrder, salesforceOpportunity } from "@/lib/integrations/mapping";
import { priceProductById } from "@/lib/pricing";
import type { Account } from "@/lib/accounts/schema";
import type { Order, OrderLine } from "@/lib/orders/types";

const priced = priceProductById("pinecrest-analytics", "USD", {
  qty: 120,
  termMonths: 12,
  customerType: "existing",
  asOf: "2026-12-03",
});
if (!priced || !priced.ok) throw new Error("fixture");
const line = {
  id: "lin_aaaaaaaa",
  productId: "pinecrest-analytics",
  productName: "Pinecrest Analytics Seat",
  sku: "PC-AN",
  qty: 120,
  termMonths: 12,
  pricing: priced,
} as unknown as OrderLine;
const order = {
  id: "ord_aaaaaaaa",
  number: "ORD-0007",
  accountId: "acc_aaaaaaaa",
  currency: "USD",
  status: "draft",
  lines: [line],
  approvals: [],
} as unknown as Order;
const account = {
  id: "acc_aaaaaaaa",
  name: "Harbor Peak Group",
  customerType: "new",
  paymentTerms: "Net 30",
} as unknown as Account;
const base = { order, account, today: "2026-12-04" };

describe("CRM and ERP mapping", () => {
  it("maps an order to an opportunity keyed by the order id", () => {
    const o = salesforceOpportunity(base);
    expect(o.externalId).toBe("ord_aaaaaaaa");
    expect(o.record.Name).toBe("Harbor Peak Group - ORD-0007");
    expect(o.record.StageName).toBe("Proposal/Price Quote");
    expect(o.record.Amount).toBe(priced.netTotalMinor / 100);
    expect(o.record.OpportunityLineItems).toHaveLength(1);
    expect(o.record.OpportunityLineItems[0]).toMatchObject({ ProductCode: "PC-AN", Quantity: 120 });
    expect(o.record.Type).toBe("New Business");
  });

  it("the stage follows the contract, and only a signed deal is booked in the ERP", () => {
    expect(salesforceOpportunity({ ...base, contractStatus: "in_review" }).record.StageName).toBe(
      "Negotiation/Review",
    );
    expect(salesforceOpportunity({ ...base, contractStatus: "active" }).record.StageName).toBe(
      "Closed Won",
    );
    expect(netsuiteSalesOrder(base).body.orderStatus.refName).toBe("Pending Approval");
    expect(netsuiteSalesOrder({ ...base, contractStatus: "signed" }).body.orderStatus.refName).toBe(
      "Pending Fulfillment",
    );
  });

  it("uses whole units for yen and major units elsewhere", () => {
    const jpy = { ...order, currency: "JPY" } as Order;
    const o = salesforceOpportunity({ ...base, order: jpy });
    expect(o.record.Amount).toBe(priced.netTotalMinor);
    expect(o.record.CurrencyIsoCode).toBe("JPY");
    const n = netsuiteSalesOrder(base);
    expect(n.body.item.items[0]!.amount).toBe(priced.netTotalMinor / 100);
    expect(n.body.entity.externalId).toBe("acc_aaaaaaaa");
  });
});
