import { expect, test } from "@playwright/test";

test("Run the golden path plays the steps, can be skipped, and stops on Escape", async ({
  page,
}) => {
  test.slow();
  // a controllable clock (it runs at normal speed until fast-forwarded) to prove a pause holds
  await page.clock.install();
  await page.goto("/quote-to-cash");
  await page.getByTestId("run-demo").click();
  const player = page.getByTestId("demo-player");
  await expect(player).toHaveAttribute("data-step", "account");
  await expect(page).toHaveURL(/\/accounts\/acc_/);

  // Left alone, it moves on by itself after the step's dwell time.
  await expect(player).toHaveAttribute("data-step", "order", { timeout: 12_000 });
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByRole("button", { name: "Resume" })).toBeVisible();
  // a minute of page time is longer than any step's dwell; paused, the step stays put
  await page.clock.runFor(60_000);
  await expect(player).toHaveAttribute("data-step", "order");
  // Pausing holds the step; skipping moves on and does the next step's real work.
  await expect(page).toHaveURL(/\/orders\/ord_/);
  await page.getByRole("button", { name: "Resume" }).click();

  for (const id of ["configure", "bundle", "health", "customer", "sync", "contract"]) {
    await page.getByRole("button", { name: "Pause" }).click();
    await page.getByTestId("demo-skip").click();
    await expect(player).toHaveAttribute("data-step", id);
    if (id === "bundle") await expect(page).toHaveURL(/\/orders\/ord_[a-z0-9]+$/);
    if (id !== "contract") await page.getByRole("button", { name: "Resume" }).click();
  }
  await expect(page).toHaveURL(/\/contracts\/ctr_/);
  await expect(page.getByTestId("demo-done")).toBeVisible();

  // It resumes after a reload, and Escape ends it.
  await page.reload();
  await expect(page.getByTestId("demo-player")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("demo-player")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("demo-player")).toHaveCount(0);
});
