import { apiFetch } from "@/lib/api/client";
import { getProduct } from "@/lib/catalog";
import type { Account } from "@/lib/accounts/schema";
import type { Contract } from "@/lib/contracts/types";
import type { Order } from "@/lib/orders/types";
import type { DemoRun } from "./demo";

export interface DemoStep {
  id: string;
  title: string;
  body: string;
  /** How long to stay on the step before moving on, in seconds. */
  seconds: number;
  /** Does the step's real work through the same API the UI uses, and says where to go. */
  run: (ids: DemoRun["ids"]) => Promise<{ href: string; ids?: DemoRun["ids"]; focus?: string }>;
}

const Q = "/quote-to-cash";

function need<T>(v: T | undefined, what: string): T {
  if (v === undefined) throw new Error(`The demo lost its ${what}. Stop it and start again.`);
  return v;
}

/** The desk as the Studio build, then the chair and mat the way the bundle adds them. */
function deskLines() {
  const desk = getProduct("altis-desk");
  const studio = desk?.presets?.find((p) => p.id === "studio");
  return [
    { productId: "altis-desk", qty: 4, termMonths: 0, selection: studio?.selection },
    { productId: "altis-chair", qty: 4, termMonths: 0 },
    { productId: "altis-desk-mat", qty: 4, termMonths: 0 },
  ];
}

export const DEMO_STEPS: DemoStep[] = [
  {
    id: "account",
    title: "Start with an account",
    body: "A new fictional customer, created through the same API the Accounts page uses. There is no login: a signed cookie scopes everything to you.",
    seconds: 6,
    run: async () => {
      const a = await apiFetch<Account>("/api/v1/accounts", { method: "POST", body: {} });
      return { href: `${Q}/accounts/${a.id}`, ids: { accountId: a.id } };
    },
  },
  {
    id: "order",
    title: "Open a proposal order",
    body: "The order exists before any product, as a proposal. Everything that follows is configured for it.",
    seconds: 6,
    run: async (ids) => {
      const o = await apiFetch<Order>("/api/v1/orders", {
        method: "POST",
        body: { accountId: need(ids.accountId, "account") },
      });
      return { href: `${Q}/orders/${o.id}`, ids: { orderId: o.id } };
    },
  },
  {
    id: "configure",
    title: "Configure the desk",
    body: "The Studio build in 3D, with the light on. The rules engine blocks impossible combinations and the price trace shows every step in exact integer math.",
    seconds: 9,
    run: async (ids) => ({
      href: `${Q}/catalog/altis-desk?order=${need(ids.orderId, "order")}&build=studio`,
    }),
  },
  {
    id: "bundle",
    title: "Add the desk, chair and mat",
    body: "Four desks with the matching chair and mat, added in one batch call. The order now moves to pricing.",
    seconds: 7,
    run: async (ids) => {
      const orderId = need(ids.orderId, "order");
      await apiFetch(`/api/v1/orders/${orderId}/lines/batch`, {
        method: "POST",
        body: { lines: deskLines() },
      });
      return { href: `${Q}/orders/${orderId}` };
    },
  },
  {
    id: "health",
    title: "Check deal health",
    body: "Try a discount on every line and see the margin and the approval path before anything changes. Nothing is applied until you choose to.",
    seconds: 8,
    run: async (ids) => ({
      href: `${Q}/orders/${need(ids.orderId, "order")}`,
      focus: '[data-testid="deal-health"]',
    }),
  },
  {
    id: "customer",
    title: "See it as the customer",
    body: "The proposal with the desk picture. Accept continues to a contract, Request changes creates a task. This is a per-session preview, not a public link.",
    seconds: 8,
    run: async (ids) => ({ href: `${Q}/orders/${need(ids.orderId, "order")}/proposal` }),
  },
  {
    id: "sync",
    title: "Preview the CRM and ERP sync",
    body: "The order as a Salesforce style Opportunity and a NetSuite style sales order, with the auth a real integration would use. Sending goes to the demo webhook inbox only.",
    seconds: 8,
    run: async (ids) => ({
      href: `${Q}/orders/${need(ids.orderId, "order")}`,
      focus: '[data-testid="sync-panel"]',
    }),
  },
  {
    id: "contract",
    title: "Generate the contract",
    body: "A standard deal needs no approval, so it can go to review or straight to signature. Signing and amending stay yours to do.",
    seconds: 8,
    run: async (ids) => {
      const c = await apiFetch<Contract>("/api/v1/contracts", {
        method: "POST",
        body: { orderId: need(ids.orderId, "order") },
      });
      return { href: `${Q}/contracts/${c.id}`, ids: { contractId: c.id } };
    },
  },
];
