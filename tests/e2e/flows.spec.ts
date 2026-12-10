import { drawSignature, sendForReview } from "../helpers/contract-ui";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function axe(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);
}

test.describe("obligation flows", () => {
  test("signing a contract creates its post-signature obligations and logs the flows that ran", async ({
    page,
  }) => {
    await page.goto("/quote-to-cash/account");
    await expect(page.getByLabel("Company name")).not.toHaveValue("");
    await page.request.post("/api/v1/flows/starter");
    const accounts = await (await page.request.get("/api/v1/accounts")).json();
    const order = await (
      await page.request.post("/api/v1/orders", { data: { accountId: accounts.data.at(-1).id } })
    ).json();
    await page.request.post(`/api/v1/orders/${order.id}/lines`, {
      data: { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
    });
    const contract = await (
      await page.request.post("/api/v1/contracts", { data: { orderId: order.id } })
    ).json();
    await page.goto(`/quote-to-cash/contracts/${contract.id}`);
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await sendForReview(page);
    await page.getByRole("button", { name: "Approve" }).click();
    await page.getByRole("button", { name: "Sign", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Type your full name").fill("Pat Example");
    await drawSignature(page, dialog);
    await dialog.getByLabel(/I have read this document/).check();
    await dialog.getByRole("button", { name: "Sign contract" }).click();
    await expect(page.getByTestId("signature-panel")).toBeVisible();

    const list = await (
      await page.request.get(`/api/v1/obligations?kind=contract&id=${contract.id}`)
    ).json();
    const titles = list.data.map((o: { title: string }) => o.title);
    expect(titles).toEqual(
      expect.arrayContaining([
        `Hold kickoff call for ${contract.number}`,
        `Invoice the first period of ${contract.number}`,
        `Send renewal notice for ${contract.number}`,
      ]),
    );
    expect(titles.some((t: string) => t.includes("annual business review"))).toBe(false); // 12 months, not 24
    const renewal = list.data.find((o: { type: string }) => o.type === "renewal");
    expect(renewal.source).toBe("contract");
    expect(renewal.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    await page.goto("/quote-to-cash/obligations/flows");
    const log = page.getByTestId("run-log");
    await expect(log.getByText("Kick off every new customer")).toBeVisible();
    await expect(log.getByText(`Created OBL-`).first()).toBeVisible();
    await axe(page);
  });

  test("build a flow in the builder, see it as a sentence, and watch it route work", async ({
    page,
  }) => {
    await page.goto("/quote-to-cash/obligations/flows");
    await page.getByRole("button", { name: "New flow" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Name").fill("Payments go to Finance");
    await dlg.getByLabel("When").selectOption("obligation_created");
    await dlg.getByRole("button", { name: "Add condition" }).click();
    await dlg.getByLabel("Condition 1 value").selectOption("payment");
    await dlg.getByLabel("Action 1", { exact: true }).selectOption("set_owner");
    await dlg.getByLabel("Action 1 owner").selectOption("Finance");
    await expect(dlg.getByText(/When an obligation is created, and type is Payment/)).toBeVisible();
    await dlg.getByRole("button", { name: "Add flow" }).click();
    const card = page.getByTestId("flow-list").getByRole("listitem").filter({
      hasText: "Payments go to Finance",
    });
    await expect(card).toContainText("assign it to Finance");

    const ob = await (
      await page.request.post("/api/v1/obligations", {
        data: { title: "Collect deposit", type: "payment" },
      })
    ).json();
    expect(ob.owner).toBe("Finance");

    await card.getByLabel(/^On/).click();
    await expect(card.getByLabel(/^On/)).not.toBeChecked();
    const off = await (
      await page.request.post("/api/v1/obligations", {
        data: { title: "Collect second deposit", type: "payment" },
      })
    ).json();
    expect(off.owner).toBe("Account manager");

    await card.getByRole("button", { name: /Delete/ }).click();
    await expect(card).toHaveCount(0);
  });
});

test("a webhook action lands in the demo inbox with a signature, and real URLs are refused", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  await page.goto("/quote-to-cash/obligations/flows");
  await page.getByRole("button", { name: "New flow" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Name").fill("Tell the inbox");
  await dlg.getByLabel("When").selectOption("obligation_created");
  await dlg.getByLabel("Action 1", { exact: true }).selectOption("webhook");
  await expect(dlg.getByText(/WEBHOOK_ALLOWED_HOSTS/)).toBeVisible();
  await dlg.getByRole("button", { name: "Add flow" }).click();
  await expect(page.getByTestId("flow-list")).toContainText("send a webhook to the demo inbox");

  await page.request.post("/api/v1/obligations", { data: { title: "Ping", type: "other" } });
  await page.reload();
  const item = page.getByTestId("webhook-list").getByRole("listitem").first();
  await expect(item).toContainText("Tell the inbox");
  await item.locator("summary").click();
  await expect(item.getByText(/sha256=[0-9a-f]{64}/)).toBeVisible();
  await expect(item.getByText(/"type": "obligation_created"/)).toBeVisible();
  await axe(page);

  const refused = await page.request.post("/api/v1/flows", {
    data: {
      name: "SSRF",
      event: "obligation_created",
      conditions: [],
      actions: [{ type: "webhook", url: "https://169.254.169.254/" }],
    },
  });
  expect(refused.status()).toBe(422);
});
