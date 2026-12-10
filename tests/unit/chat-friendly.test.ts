import { describe, expect, it } from "vitest";
import { friendly, providerError } from "@/lib/chat/turn";

/** What the SDK throws once its retries are spent: no status of its own, the provider's answer inside. */
const retried = (last: unknown) => ({
  name: "AI_RetryError",
  reason: "maxRetriesExceeded",
  lastError: last,
});

describe("provider errors under the SDK's retry wrapper", () => {
  it("reads the status of the last attempt, so a spent per-minute cap is named as such", () => {
    const rate = {
      name: "AI_APICallError",
      statusCode: 429,
      responseBody: "Rate limit reached: TPM",
    };
    expect(providerError(retried(rate))).toBe(rate);
    expect(friendly(retried(rate))).toContain("free per-minute limit");
    expect(
      friendly(retried({ statusCode: 429, responseBody: "Limit on tokens per day (TPD)" })),
    ).toContain("free daily limit");
  });

  it("keeps an error with its own status, and stays generic for anything else", () => {
    const own = { statusCode: 500, lastError: { statusCode: 429 } };
    expect(providerError(own)).toBe(own);
    expect(friendly(own)).toContain("Something went wrong");
    expect(friendly(retried(new TypeError("fetch failed")))).toContain("Something went wrong");
    expect(friendly(null)).toContain("Something went wrong");
  });
});
