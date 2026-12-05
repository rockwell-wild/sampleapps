import { expect, test } from "@playwright/test";

/** Review finding P2-14: the assistant takes focus every time it opens, and on a phone it is modal. */

test("reopening the assistant moves focus to the message box, closing returns it", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/catalog");
  const toggle = page.getByTestId("chat-toggle");
  const box = page.getByLabel("Message the assistant");
  await toggle.click();
  await expect(box).toBeFocused();
  await toggle.click();
  await expect(page.getByTestId("chat-drawer")).toBeHidden();
  await expect(toggle).toBeFocused();
  await toggle.click();
  await expect(box).toBeFocused();
  // Side by side on a wide screen: the page stays usable.
  await expect(page.locator("#main")).not.toHaveAttribute("inert", "");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the full-screen assistant is a modal dialog; Escape closes it and the page comes back", async ({
    page,
  }) => {
    await page.goto("/quote-to-cash/catalog");
    const toggle = page.getByTestId("chat-toggle");
    await toggle.click();
    const drawer = page.getByRole("dialog", { name: "Assistant" });
    await expect(drawer).toHaveAttribute("aria-modal", "true");
    await expect(page.getByLabel("Message the assistant")).toBeFocused();
    await expect(page.locator("#main")).toHaveAttribute("inert", "");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("chat-drawer")).toBeHidden();
    await expect(page.locator("#main")).not.toHaveAttribute("inert", "");
    await expect(page.locator("[inert]")).toHaveCount(0);
    await expect(toggle).toBeFocused();
  });
});
