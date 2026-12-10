import { afterEach, describe, expect, it, vi } from "vitest";

/** Review finding P2-5, browser side: list screens follow the cursor and still show every record. */

vi.mock("@/lib/q2c/toasts", () => ({ useToasts: { getState: () => ({ push: () => {} }) } }));
vi.mock("@/lib/api/log-store", () => ({ useApiLog: { getState: () => ({ push: () => {} }) } }));

const { apiFetchAll } = await import("@/lib/api/client");

afterEach(() => vi.unstubAllGlobals());

describe("apiFetchAll", () => {
  it("follows nextCursor to the last page and keeps the first page's other fields", async () => {
    const urls: string[] = [];
    const pages = [
      { data: [1, 2], nextCursor: "c1", today: "2026-12-10" },
      { data: [3, 4], nextCursor: "c2", today: "2026-12-10" },
      { data: [5], nextCursor: null, today: "2026-12-10" },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        return new Response(JSON.stringify(pages.shift()), { status: 200 });
      }),
    );
    const r = await apiFetchAll<number, { today: string }>(
      "/api/v1/obligations?kind=order&id=ord_a",
    );
    expect(r).toEqual({ data: [1, 2, 3, 4, 5], today: "2026-12-10" });
    expect(urls).toEqual([
      "/api/v1/obligations?kind=order&id=ord_a&limit=100",
      "/api/v1/obligations?kind=order&id=ord_a&limit=100&cursor=c1",
      "/api/v1/obligations?kind=order&id=ord_a&limit=100&cursor=c2",
    ]);
  });
});
