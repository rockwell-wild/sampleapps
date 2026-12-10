import { expect, test, type Page } from "@playwright/test";
import { ownVisitor } from "./visitor";

ownVisitor(test);

/** True when the element or one of its ancestors is inert. */
const inert = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((e) => e.closest("[inert]") !== null);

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
  await expect.poll(() => inert(page, "#main")).toBe(false);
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
    // The page behind is inert (through an ancestor); the toaster's live region is not.
    await expect.poll(() => inert(page, "#main")).toBe(true);
    await expect.poll(() => inert(page, "[role=status][aria-live]")).toBe(false);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("chat-drawer")).toBeHidden();
    await expect(page.locator("[inert]")).toHaveCount(0);
    await expect(toggle).toBeFocused();
  });
});
