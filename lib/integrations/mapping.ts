import type { Account } from "@/lib/accounts/schema";
import type { ContractStatus } from "@/lib/contracts/types";
import { orderStage, type OrderStage } from "@/lib/orders/stage";
import type { Order } from "@/lib/orders/types";

/**
 * Pure mappings from an order to the payloads a CRM and an ERP would want. The field names follow
 * those systems' public conventions closely enough to show the mapping, but nothing here calls
 * them: the demo only sends the result to its own signed webhook inbox.
 */

const major = (minor: number, currency: string) => (currency === "JPY" ? minor : minor / 100);

const SF_STAGE: Record<OrderStage, string> = {
  proposal: "Prospecting",
  pricing: "Proposal/Price Quote",
  approval: "Negotiation/Review",
  document: "Negotiation/Review",
  review: "Negotiation/Review",
  signing: "Negotiation/Review",
  signed: "Closed Won",
};

export interface SyncInput {
  order: Order;
  account: Account;
  contractStatus?: ContractStatus | null;
  /** ISO date used for CloseDate and tranDate, so the payload is reproducible. */
  today: string;
}

export function salesforceOpportunity({ order, account, contractStatus, today }: SyncInput) {
  const stage = orderStage(order, contractStatus);
  const net = order.lines.reduce((a, l) => a + l.pricing.netTotalMinor, 0);
  return {
    sobject: "Opportunity",
    operation: "upsert",
    externalIdField: "Quote_to_Cash_Id__c",
    externalId: order.id,
    record: {
      Name: `${account.name} - ${order.number}`,
      AccountExternalId__c: account.id,
      StageName: SF_STAGE[stage],
      CloseDate: today,
      Amount: major(net, order.currency),
      CurrencyIsoCode: order.currency,
      Type: account.customerType === "new" ? "New Business" : "Existing Business",
      Description: `Order ${order.number}, ${order.lines.length} line${order.lines.length === 1 ? "" : "s"}.`,
      OpportunityLineItems: order.lines.map((l) => ({
        ProductCode: l.sku,
        Name: l.productName,
        Quantity: l.qty,
        TotalPrice: major(l.pricing.netTotalMinor, order.currency),
        UnitPrice:
          l.qty > 0 ? major(Math.round(l.pricing.netTotalMinor / l.qty), order.currency) : 0,
        Description: l.termMonths ? `${l.termMonths} month term` : "One-time",
      })),
    },
  };
}

export function netsuiteSalesOrder({ order, account, contractStatus, today }: SyncInput) {
  const stage = orderStage(order, contractStatus);
  return {
    recordType: "salesOrder",
    operation: "create",
    externalId: order.id,
    body: {
      tranId: order.number,
      tranDate: today,
      entity: { externalId: account.id, refName: account.name },
      currency: { refName: order.currency },
      terms: { refName: account.paymentTerms },
      // The ERP only books signed deals; earlier stages are pending approval there.
      orderStatus: {
        id: stage === "signed" ? "B" : "A",
        refName: stage === "signed" ? "Pending Fulfillment" : "Pending Approval",
      },
      memo: `Quote-to-Cash ${order.number}`,
      item: {
        items: order.lines.map((l) => ({
          item: { externalId: l.sku, refName: l.productName },
          quantity: l.qty,
          amount: major(l.pricing.netTotalMinor, order.currency),
          rate: l.qty > 0 ? major(Math.round(l.pricing.netTotalMinor / l.qty), order.currency) : 0,
          description: l.termMonths ? `${l.termMonths} month term` : "One-time",
        })),
      },
    },
  };
}

/** How a real integration would authenticate. Illustrative only: the hosts do not exist. */
export const AUTH_EXAMPLE = {
  note: "Illustrative. These hosts are fictional, and this demo sends nothing to them.",
  token: {
    method: "POST",
    url: "https://login.crm.example/oauth2/token",
    body: "grant_type=client_credentials&client_id=<id>&client_secret=<secret>&scope=opportunity.write",
  },
  request: {
    salesforce: {
      method: "PATCH",
      url: "https://crm.example/services/data/v60.0/sobjects/Opportunity/Quote_to_Cash_Id__c/{externalId}",
      headers: { Authorization: "Bearer <access_token>", "Content-Type": "application/json" },
    },
    netsuite: {
      method: "PUT",
      url: "https://erp.example/services/rest/record/v1/salesOrder/eid:{externalId}",
      headers: { Authorization: "Bearer <access_token>", "Content-Type": "application/json" },
    },
  },
  idempotency:
    "Both calls are upserts keyed by the order id, so retrying never duplicates a record.",
} as const;
