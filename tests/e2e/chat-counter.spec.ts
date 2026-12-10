import { expect, test, type Page } from "@playwright/test";
import { ownVisitor } from "./visitor";

ownVisitor(test);

const left = async (p: Page) => {
  const t = (await p.getByTestId("chat-left").textContent()) ?? "";
  return Number(/(\d+) messages? left/.exec(t)?.[1] ?? NaN);
};

async function open(page: Page) {
  await page.goto("/quote-to-cash/catalog");
  await page.getByTestId("chat-toggle").click();
  await expect(page.getByTestId("chat-left")).toContainText("messages left today");
}

async function send(page: Page, text: string) {
  await page.getByLabel("Message the assistant").fill(text);
  await page.getByRole("button", { name: "Send" }).click();
}

test("the remaining-messages counter goes down after a completed turn", async ({ page }) => {
  await open(page);
  const before = await left(page);
  await send(page, "What can you do?");
  await expect(page.getByTestId("chat-assistant")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => left(page)).toBe(before - 1);
});

test("a turn that ends without text still ends: no stuck Thinking, a plain answer, a lower counter", async ({
  page,
}) => {
  await open(page);
  const before = await left(page);
  await send(page, "[[empty]] explain this");
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("status").filter({ hasText: "Thinking" })).toHaveCount(0);
  await expect.poll(() => left(page)).toBe(before - 1);
  await expect(page.getByTestId("chat-assistant").last()).toContainText("ran out of room");
});
