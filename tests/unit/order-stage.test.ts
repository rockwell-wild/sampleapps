import { describe, expect, it } from "vitest";
import { orderStage, STAGE_LABEL, stageNext } from "@/lib/orders/stage";
import type { Order } from "@/lib/orders/types";

const line = (discountBps = 0) =>
  ({
    id: "lin_aaaaaaaa",
    pricing: { netTotalMinor: 100_00 },
    adjust: discountBps ? { discountBps } : undefined,
  }) as never;
const order = (over: Partial<Order> = {}): Order =>
  ({ currency: "USD", lines: [], approvals: [], contractId: null, ...over }) as Order;

describe("order stage", () => {
  it("starts as a proposal, then moves to pricing once it has lines", () => {
    expect(orderStage(order())).toBe("proposal");
    expect(orderStage(order({ lines: [line()] }))).toBe("pricing");
  });

  it("waits on discount approval when a line is over the limit", () => {
    expect(orderStage(order({ lines: [line(2500)] }))).toBe("approval");
  });

  it("follows the contract once there is one", () => {
    const o = order({ lines: [line()] });
    expect(orderStage(o, "draft")).toBe("document");
    expect(orderStage(o, "in_review")).toBe("review");
    expect(orderStage(o, "approved")).toBe("signing");
    expect(orderStage(o, "signed")).toBe("signed");
    expect(orderStage(o, "active")).toBe("signed");
  });

  it("has a label and a next step for every stage", () => {
    for (const s of Object.keys(STAGE_LABEL) as Array<keyof typeof STAGE_LABEL>) {
      expect(STAGE_LABEL[s]).toBeTruthy();
      expect(stageNext(s)).toBeTruthy();
    }
  });
});
