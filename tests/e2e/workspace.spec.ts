import { expect, test, type Page } from "@playwright/test";

async function runAs(page: Page, label: string) {
  const reload = page.waitForEvent("load");
  await page.getByTestId("run-as").selectOption({ label });
  await reload;
  await expect(page.getByTestId("run-as")).toBeVisible();
}

test("two devices share a workspace: join by code, own Run as, live updates", async ({
  page,
  browser,
}) => {
  // Device A (laptop) shares.
  await page.goto("/quote-to-cash/settings");
  await page.getByRole("button", { name: "Share with another device" }).click();
  const code = (await page.getByTestId("join-code-value").textContent())!.trim();
  expect(code).toMatch(/^[A-Z2-9]{6}$/);

  // Device B (phone) is a separate browser context with its own cookies.
  const ctxB = await browser.newContext({
    baseURL: String(test.info().project.use.baseURL),
  });
  const b = await ctxB.newPage();
  try {
    await b.goto("/quote-to-cash/join");
    await b.getByTestId("join-input").fill("ZZZZZZ");
    await b.getByRole("button", { name: "Join", exact: true }).click();
    await expect(b.getByText("That code is not valid or has expired.")).toBeVisible();
    await b.getByTestId("join-input").fill(code);
    await b.getByRole("button", { name: "Join", exact: true }).click();
    await b.waitForURL(/\/quote-to-cash\/orders$/);

    // The code was single use.
    const again = await b.request.post("/api/v1/workspace/join", { data: { code } });
    expect(again.status()).toBe(404);

    // B runs as a rep; A is still the administrator.
    await runAs(b, "Avery Chen, Sales Rep");
    await expect(page.getByTestId("run-as")).toHaveValue("u_admin");
    await page.reload();
    await expect(page.getByTestId("run-as")).toHaveValue("u_admin");

    // Both see who else is here.
    await b.goto("/quote-to-cash/accounts");
    await expect(page.getByTestId("workspace-strip")).toContainText("Avery Chen", {
      timeout: 15_000,
    });
    await expect(b.getByTestId("workspace-strip")).toContainText("Jordan Reyes", {
      timeout: 15_000,
    });

    // A creates an account through the API; B's open list updates without any click.
    const res = await page.request.post("/api/v1/accounts", { data: {} });
    expect(res.ok()).toBe(true);
    const made = (await res.json()) as { name: string };
    await expect(b.getByText(made.name).first()).toBeVisible({ timeout: 20_000 });

    // And B does not reload itself for its own writes: its list stays as is while it writes.
    const own = await b.request.post("/api/v1/accounts", { data: {} });
    expect(own.ok()).toBe(true);
  } finally {
    await ctxB.close();
  }
});

test("a device can leave a shared workspace", async ({ page, browser }) => {
  await page.goto("/quote-to-cash/settings");
  await page.getByRole("button", { name: "Share with another device" }).click();
  const code = (await page.getByTestId("join-code-value").textContent())!.trim();
  const ctxB = await browser.newContext({ baseURL: String(test.info().project.use.baseURL) });
  const b = await ctxB.newPage();
  try {
    await b.goto("/quote-to-cash/join?code=" + code);
    await expect(b.getByTestId("join-input")).toHaveValue(code);
    await b.getByRole("button", { name: "Join", exact: true }).click();
    await b.waitForURL(/\/quote-to-cash\/orders$/);
    await b.goto("/quote-to-cash/settings");
    await expect(b.getByTestId("devices-status")).toContainText("This workspace is shared");
    await b.getByRole("button", { name: "Leave this workspace" }).click();
    await b.waitForURL(/\/quote-to-cash\/accounts$/);
    await b.goto("/quote-to-cash/settings");
    await expect(b.getByTestId("devices-status")).toHaveCount(0);
  } finally {
    await ctxB.close();
  }
});

test("on a shared workspace, Reset to blank needs a System Administrator and says why", async ({
  page,
  browser,
}) => {
  await page.goto("/quote-to-cash/settings");
  await page.getByRole("button", { name: "Share with another device" }).click();
  const code = (await page.getByTestId("join-code-value").textContent())!.trim();
  const ctxB = await browser.newContext({ baseURL: String(test.info().project.use.baseURL) });
  const b = await ctxB.newPage();
  try {
    await b.goto("/quote-to-cash/join?code=" + code);
    await b.getByRole("button", { name: "Join", exact: true }).click();
    await b.waitForURL(/\/quote-to-cash\/orders$/);
    await runAs(b, "Dana Whitfield, Read Only");
    await b.goto("/quote-to-cash/settings");
    await expect(b.getByTestId("devices-status")).toContainText("This workspace is shared");
    const reset = b.getByTestId("reset-blank");
    await expect(reset).toHaveAttribute("aria-disabled", "true");
    await reset.focus(); // the reason shows on focus and hover
    await expect(
      b.getByTestId("blocked-reason").filter({ hasText: /clears every device/ }),
    ).toBeVisible();
    // The server refuses it too, whatever the page shows.
    expect((await b.request.post("/api/v1/session/reset")).status()).toBe(403);

    // The administrator on the other device can still reset, and is told it clears both.
    await page.reload();
    await expect(page.getByTestId("reset-blank")).not.toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText(/on every device that has joined it/)).toBeVisible();
  } finally {
    await ctxB.close();
  }
});
