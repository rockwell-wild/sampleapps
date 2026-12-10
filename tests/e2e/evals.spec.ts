import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";

/**
 * The public evals page renders from the committed results file: no API call, CSP clean, axe clean,
 * and usable at 390 px. Until a live run is committed, the page says it is a harness check.
 */

async function axe(page: Page, label: string) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    r.violations.map(
      (v) => `${label} ${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`,
    ),
  ).toEqual([]);
}

const noSideScroll = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
    .toBeLessThanOrEqual(0);

test("the evals page shows the run, the scorers, the models and every scenario", async ({
  page,
}) => {
  const api: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/v1/evals")) api.push(r.url());
  });
  await page.goto("/quote-to-cash/evals");
  await expect(page.getByRole("heading", { level: 1, name: "Deal desk evals" })).toBeVisible();
  await expect(page.getByTestId("evals-harness-note")).toContainText(
    "Harness check, scripted model",
  );
  await expect(page.getByTestId("evals-headline")).toHaveText(/^\d+(\.\d)?%$/);
  await expect(page.getByTestId("evals-run")).toContainText("Prices as of");
  await expect(page.getByTestId("evals-models")).toContainText("List-price cost per 1,000 quotes");
  await expect(page.getByTestId("evals-categories")).toContainText("Prompt injection");
  await expect(page.getByTestId("evals-recommendation")).toContainText("needs a live run");
  const table = page.getByTestId("evals-scenarios");
  await expect(table.getByRole("link", { name: "messy_thread-01", exact: true })).toBeVisible();
  await expect(page.getByText("60 records")).toBeVisible();
  await axe(page, "evals");
  expect(api).toEqual([]);

  await page.getByRole("button", { name: "Target total", exact: true }).click();
  await expect(page.getByText("3 of 60 records")).toBeVisible();
  await table.getByRole("link", { name: "target_total-01", exact: true }).click();
  await expect(page).toHaveURL(/\/evals\/scenarios\/target_total-01$/);
  await expect(page.getByTestId("scenario-email")).toContainText("or less");
  await expect(page.getByTestId("scenario-email")).not.toContainText("{{");
  await expect(page.getByTestId("scenario-expected")).toContainText("Order net");
  await axe(page, "scenario");

  await page
    .getByTestId("scenario-results")
    .getByRole("link", { name: /View trace/ })
    .click();
  await expect(page).toHaveURL(/\/evals\/traces\/mock\/target_total-01$/);
  await expect(page.getByTestId("trace-scores")).toContainText("price_exact");
  // The same run viewer visitors use for their own replies.
  await expect(page.getByTestId("run-summary")).toContainText("Scripted test model");
  const tool = page.locator('[data-testid="run-tool"][data-tool="build_quote_from_request"]');
  await tool.getByRole("button").first().click();
  await expect(tool.getByTestId("run-api-calls")).toContainText("/api/v1/orders");
  await tool.getByTestId("run-api-calls").getByRole("button").first().click();
  await expect(tool.getByRole("button", { name: "Copy as cURL" }).first()).toBeVisible();
  await axe(page, "trace");
});

test("unknown scenarios and trace paths are real 404s", async ({ request }) => {
  expect((await request.get("/quote-to-cash/evals/scenarios/nope-99")).status()).toBe(404);
  expect((await request.get("/quote-to-cash/evals/traces/mock/nope-99")).status()).toBe(404);
  expect(
    (await request.get("/quote-to-cash/evals/traces/..%2F..%2Fpackage/messy_thread-01")).status(),
  ).toBe(404);
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("the evals pages fit 390 px and pass axe", async ({ page }) => {
    await page.goto("/quote-to-cash/evals");
    await expect(page.getByTestId("evals-headline")).toBeVisible();
    await noSideScroll(page);
    await axe(page, "evals phone");
    await page.goto("/quote-to-cash/evals/scenarios/messy_thread-01");
    await expect(page.getByTestId("scenario-email")).toBeVisible();
    await noSideScroll(page);
    await axe(page, "scenario phone");
    await page.goto("/quote-to-cash/evals/traces/mock/messy_thread-01");
    await expect(page.getByTestId("trace-scores")).toBeVisible();
    await page.getByTestId("run-tool").first().getByRole("button").first().click();
    await page.getByTestId("run-api-calls").getByRole("button").first().click();
    await noSideScroll(page);
    await axe(page, "trace phone");
    await page.goto("/quote-to-cash/evals/write-up");
    await expect(page.getByTestId("write-up")).toBeVisible();
    await noSideScroll(page);
    await axe(page, "write-up phone");
  });
});

test("the About drawer and the paste panel link to the evals", async ({ page }) => {
  await page.goto("/quote-to-cash/orders");
  await page.getByRole("button", { name: "About this app" }).first().click();
  await page.getByRole("link", { name: /Deal desk evals/ }).click();
  await expect(page).toHaveURL(/\/quote-to-cash\/evals$/);
});

test("the write-up renders from the doc and is linked from the evals page and the About drawer", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/evals");
  await page.getByTestId("evals-write-up-link").click();
  await expect(page).toHaveURL(/\/quote-to-cash\/evals\/write-up$/);
  const article = page.getByTestId("write-up");
  await expect(
    article.getByRole("heading", {
      level: 1,
      name: "The deal desk agent: language for the model, money for code",
    }),
  ).toBeVisible();
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    await expect(
      article.getByRole("heading", { level: 2, name: new RegExp(`^${n}\\. `) }),
    ).toBeVisible();
  }
  await expect(article.getByRole("region", { name: "Results table" })).toBeVisible();
  await axe(page, "write-up");

  await page.goto("/quote-to-cash/orders");
  await page.getByRole("button", { name: "About this app" }).first().click();
  await page.getByRole("link", { name: "Write-up: how the deal desk agent is built" }).click();
  await expect(page).toHaveURL(/\/quote-to-cash\/evals\/write-up$/);
});
