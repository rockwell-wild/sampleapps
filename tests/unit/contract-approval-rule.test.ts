import { describe, expect, it } from "vitest";
import {
  APPROVAL_REVIEW_DISCOUNT_BPS,
  APPROVAL_VALUE_USD_MINOR,
  contractApproval,
} from "@/lib/contracts/approval-rule";
import type { Order } from "@/lib/orders/types";

const line = (net: number, discountBps = 0) =>
  ({
    id: "lin_aaaaaaaa",
    pricing: { netTotalMinor: net },
    adjust: discountBps ? { discountBps } : undefined,
  }) as never;
const order = (over: Partial<Order> = {}): Order =>
  ({ currency: "USD", lines: [line(5_000_00)], approvals: [], ...over }) as Order;

describe("contract approval rule", () => {
  it("is not required for a standard deal", () => {
    expect(contractApproval({ kind: "master" }, order())).toEqual({ required: false, reasons: [] });
  });

  it("is required at or above the value threshold, and not just below it", () => {
    const at = contractApproval(
      { kind: "master" },
      order({ lines: [line(APPROVAL_VALUE_USD_MINOR)] }),
    );
    expect(at.required).toBe(true);
    expect(at.reasons[0]).toMatch(/threshold/);
    expect(
      contractApproval({ kind: "master" }, order({ lines: [line(APPROVAL_VALUE_USD_MINOR - 1)] }))
        .required,
    ).toBe(false);
  });

  it("measures the threshold in USD, whatever the order's currency", () => {
    // 100,000 JPY is about 670 USD, nowhere near the threshold; 100 million JPY is above it.
    expect(
      contractApproval({ kind: "master" }, order({ currency: "JPY", lines: [line(100_000)] }))
        .required,
    ).toBe(false);
    expect(
      contractApproval({ kind: "master" }, order({ currency: "JPY", lines: [line(100_000_000)] }))
        .required,
    ).toBe(true);
  });

  it("is required for a deep discount, and not just under the limit", () => {
    const deep = contractApproval(
      { kind: "master" },
      order({ lines: [line(5_000_00, APPROVAL_REVIEW_DISCOUNT_BPS)] }),
    );
    expect(deep.required).toBe(true);
    expect(deep.reasons[0]).toMatch(/discount of 10% or more/);
    expect(
      contractApproval(
        { kind: "master" },
        order({ lines: [line(5_000_00, APPROVAL_REVIEW_DISCOUNT_BPS - 1)] }),
      ).required,
    ).toBe(false);
  });

  it("is required once an over-limit discount was approved on the order", () => {
    const r = contractApproval(
      { kind: "master" },
      order({ approvals: [{ at: "x", action: "approved", actor: "You", fingerprint: "f" }] }),
    );
    expect(r.required).toBe(true);
    expect(r.reasons[0]).toMatch(/own sign-off/);
  });

  it("always applies to amendments, and lists every reason that holds", () => {
    expect(contractApproval({ kind: "amendment" }, order()).required).toBe(true);
    const many = contractApproval(
      { kind: "master" },
      order({
        lines: [line(APPROVAL_VALUE_USD_MINOR, 1500)],
        approvals: [{ at: "x", action: "approved", actor: "You", fingerprint: "f" }],
      }),
    );
    expect(many.reasons).toHaveLength(3);
  });
});
