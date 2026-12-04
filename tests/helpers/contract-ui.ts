import { expect, type Locator, type Page } from "@playwright/test";

/** Draw a short signature on the sign dialog's pad with the mouse. */
export async function drawSignature(page: Page, scope: Locator = page.getByRole("dialog")) {
  const pad = scope.getByTestId("signature-pad");
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  const at = (fx: number, fy: number) => [box.x + box.width * fx, box.y + box.height * fy] as const;
  await page.mouse.move(...at(0.1, 0.6));
  await page.mouse.down();
  for (const [fx, fy] of [
    [0.2, 0.3],
    [0.3, 0.7],
    [0.45, 0.35],
    [0.6, 0.65],
    [0.8, 0.4],
  ] as const)
    await page.mouse.move(...at(fx, fy), { steps: 4 });
  await page.mouse.up();
  await expect(pad).not.toHaveAttribute("data-strokes", "0");
}

/** Open the review dialog, invite one reviewer (moves the draft into review) and close it. */
export async function sendForReview(page: Page, name = "Rae Reviewer", email = "rae@example.com") {
  await page.getByRole("button", { name: /Send for (review|approval)/ }).click();
  const dialog = page.getByRole("dialog", { name: /for review/ });
  await dialog.getByLabel("Reviewer name").fill(name);
  await dialog.getByLabel("Reviewer email").fill(email);
  await dialog.getByRole("button", { name: "Send invite" }).click();
  await expect(dialog.getByTestId("reviewer-list")).toContainText(email);
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);
}
