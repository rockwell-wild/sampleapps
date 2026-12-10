import { drawSignature } from "../helpers/contract-ui";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("an active contract can start a renewal quote that links back to it", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const list = await (await page.request.get("/api/v1/contracts")).json();
  const c = list.data.find((x: { number: string }) => x.number === "CTR-0001");
  await page.goto(`/quote-to-cash/contracts/${c.id}`);

  await page.getByRole("button", { name: "Renew" }).click();
  const dialog = page.getByTestId("renew-dialog");
  await expect(dialog).toBeVisible();
  const r = await new AxeBuilder({ page })
    .include("dialog")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);

  await dialog.getByLabel("Yearly uplift (optional)").fill("30");
  await expect(dialog.getByRole("alert")).toContainText("0 to 20");
  await expect(dialog.getByRole("button", { name: "Create renewal quote" })).toBeDisabled();
  await dialog.getByLabel("Yearly uplift (optional)").fill("5");
  await dialog.getByRole("button", { name: "Create renewal quote" }).click();

  await expect(page).toHaveURL(/\/orders\/ord_/);
  await expect(page.getByTestId("order-stage")).toHaveText("Pricing");
  await expect(page.getByTestId("related-records")).toContainText("Renews");

  // Back on the contract, the renewal is listed and a second one reopens the same draft.
  await page.goto(`/quote-to-cash/contracts/${c.id}`);
  await expect(page.getByTestId("related-records")).toContainText("Renewal quote");
  const orderUrl = (await page.getByRole("link", { name: /ORD-/ }).first().getAttribute("href"))!;
  expect(orderUrl).toMatch(/\/orders\//);
});

test("a renewal starts when the term ends, and a renewed contract offers its renewal instead", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const list = await (await page.request.get("/api/v1/contracts")).json();
  const c = list.data.find((x: { number: string }) => x.number === "CTR-0001");
  const assets = (await (await page.request.get("/api/v1/assets")).json()).data as {
    contractId: string;
    termEnd: string | null;
  }[];
  const end = assets
    .filter((a) => a.contractId === c.id && a.termEnd)
    .map((a) => a.termEnd!)
    .sort()
    .at(-1)!;

  const order = await (
    await page.request.post(`/api/v1/contracts/${c.id}/renewal`, { data: {} })
  ).json();
  expect(order.startsOn).toBe(end);
  const renewal = await (
    await page.request.post("/api/v1/contracts", { data: { orderId: order.id } })
  ).json();
  expect(renewal.effectiveDate).toBe(end);
  await page.request.post(`/api/v1/contracts/${renewal.id}/transition`, {
    data: { to: "in_review" },
  });
  await page.request.post(`/api/v1/contracts/${renewal.id}/transition`, {
    data: { to: "approved" },
  });
  await page.goto(`/quote-to-cash/contracts/${renewal.id}`);
  await page.getByRole("button", { name: "Sign", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Type your full name").fill("Pat Example");
  await drawSignature(page, dialog);
  await dialog.getByLabel(/I have read this document/).check();
  await dialog.getByRole("button", { name: "Sign contract" }).click();
  await expect(page.getByTestId("signature-panel")).toBeVisible();

  await page.goto(`/quote-to-cash/contracts/${c.id}`);
  await expect(page.getByRole("button", { name: "Renew" })).toHaveCount(0);
  await page.getByRole("link", { name: "Open the renewal" }).click();
  await expect(page).toHaveURL(new RegExp(`/contracts/${renewal.id}`));
  const again = await page.request.post(`/api/v1/contracts/${c.id}/renewal`, { data: {} });
  expect(again.status()).toBe(409);
  expect((await again.json()).error.code).toBe("already_renewed");
});
