import { APICallError, RetryError } from "ai";
import { describe, expect, it } from "vitest";
import { friendly, providerStatus } from "@/lib/chat/turn";

const apiError = (statusCode: number, responseBody = "") =>
  new APICallError({
    message: "provider said no",
    url: "https://api.example.test/v1/chat",
    requestBodyValues: {},
    statusCode,
    responseBody,
  });

/** What the SDK throws once its retries of a retryable answer (429, 5xx) run out. */
const retried = (last: unknown) =>
  new RetryError({
    message: "Failed after 3 attempts",
    reason: "maxRetriesExceeded",
    errors: [last, last, last],
  });

const DAILY = "The model provider's free daily limit is reached.";
const MINUTE = "The model provider's free per-minute limit was reached.";
const GENERIC = "Something went wrong with the assistant. Please try again.";

describe("provider errors", () => {
  it("reads the status of a plain provider error", () => {
    expect(providerStatus(apiError(503))).toBe(503);
    expect(friendly(apiError(429, "Rate limit reached: tokens per day (TPD)"))).toMatch(DAILY);
    expect(friendly(apiError(429, "Rate limit reached: tokens per minute"))).toMatch(MINUTE);
  });

  it("reads the status through the SDK's RetryError, which has none of its own", () => {
    expect(providerStatus(retried(apiError(429)))).toBe(429);
    expect(friendly(retried(apiError(429, "Limit 500000, TPD")))).toMatch(DAILY);
    expect(friendly(retried(apiError(429, "requests per minute")))).toMatch(MINUTE);
    expect(friendly(retried(apiError(500)))).toBe(GENERIC);
  });

  it("has no status when the call got no answer", () => {
    expect(providerStatus(new TypeError("fetch failed"))).toBeNull();
    expect(providerStatus(null)).toBeNull();
    expect(friendly(new TypeError("fetch failed"))).toBe(GENERIC);
  });
});
