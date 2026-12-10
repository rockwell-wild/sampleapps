import { expect, test, type Page } from "@playwright/test";
import { ownVisitor } from "./visitor";

ownVisitor(test);

async function say(page: Page, text: string) {
  const before = await page.getByTestId("chat-user").count();
  await page.getByLabel("Message the assistant").fill(text);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByTestId("chat-user")).toHaveCount(before + 1);
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("status").filter({ hasText: "Thinking" })).toHaveCount(0);
}

test("the assistant answers from a report, saves it, pins it, and builds a custom object", async ({
  page,
}) => {
  test.slow();
  await page.goto("/quote-to-cash");
  expect((await page.request.post("/api/v1/samples", { data: { kind: "deals" } })).ok()).toBe(true);
  await page.goto("/quote-to-cash");
  await page.getByTestId("chat-toggle").click();
  await expect(page.getByTestId("chat-drawer")).toBeVisible();

  await say(page, "Run a report on closed won by industry");
  await expect(page.locator('[data-testid="chat-tool"][data-tool="run_report"]')).toContainText(
    "done",
  );
  const card = page.locator('[data-testid="chat-card"][data-kind="report"]');
  await expect(card).toContainText("Closed won by industry");
  await expect(card).toContainText("not saved");
  expect(
    (
      (await (await page.request.get("/api/v1/reports")).json()).data as { standard: boolean }[]
    ).filter((r) => !r.standard),
  ).toHaveLength(0);

  await say(page, "Run a report on closed won by industry and save it");
  await expect(
    card.last().getByRole("link", { name: /Open Closed won by industry/ }),
  ).toBeVisible();
  const mine = (
    (await (await page.request.get("/api/v1/reports")).json()).data as {
      id: string;
      standard: boolean;
      name: string;
    }[]
  ).filter((r) => !r.standard);
  expect(mine).toHaveLength(1);
  expect(mine[0]!.name).toBe("Closed won by industry");

  await say(page, "Put that on a dashboard");
  const dash = page.locator('[data-testid="chat-card"][data-kind="dashboard"]');
  await expect(dash).toContainText('Added "Closed won by industry" as a bar');
  await dash.getByRole("link", { name: /Open/ }).click();
  await expect(page.getByRole("region", { name: "Closed won by industry" })).toBeVisible();

  // a custom object, its records, and it is a report type
  if (!(await page.getByTestId("chat-drawer").isVisible()))
    await page.getByTestId("chat-toggle").click();
  await expect(page.getByLabel("Message the assistant")).toBeVisible();
  await say(page, "Create a site object");
  const obj = page.locator('[data-testid="chat-card"][data-kind="object"]').first();
  await expect(obj).toContainText("Sites");
  await expect(obj).toContainText("Kind (picklist)");
  await say(page, "Add site depot cost 10");
  await say(page, "Add site office cost 7");
  const sources = (await (await page.request.get("/api/v1/reports/sources")).json()).data as {
    label: string;
    records: number;
  }[];
  expect(sources.find((s) => s.label === "Sites")?.records).toBe(2);
});
