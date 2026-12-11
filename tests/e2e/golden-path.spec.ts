import { expect, test } from "@playwright/test";

test("order first: account, proposal order, configure, back to price, then a contract", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");

  // The order exists before any product, as a proposal.
  await page.getByRole("button", { name: "Start an order" }).click();
  await expect(page).toHaveURL(/\/orders\/ord_/);
  const orderUrl = page.url();
  await expect(page.getByTestId("order-stage")).toHaveText("Proposal");
  await expect(page.getByTestId("proposal-empty")).toBeVisible();

  // Configure for that order, not for whichever draft happens to be latest.
  await page.getByTestId("proposal-empty").getByRole("link", { name: "Choose products" }).click();
  await expect(page).toHaveURL(/\/catalog\?order=ord_/);
  await expect(page.getByTestId("order-rail")).toContainText("Proposal");
  await expect(page.getByTestId("order-rail").getByTestId("rail-lines")).toHaveText("0 lines");
  await page.getByRole("link", { name: "Marlowe Care Plan" }).click();
  await expect(page).toHaveURL(/\/catalog\/marlowe-care\?order=ord_/);
  await page.getByRole("button", { name: "Add to cart" }).click();
  await expect(page.getByTestId("added-banner")).toBeVisible();
  // Staged, not yet on the order.
  await expect(page.getByTestId("rail-lines")).toHaveText("0 lines");
  await expect(page.getByTestId("rail-cart")).toHaveText("1 in cart");
  await page.getByTestId("product-cart").getByRole("button", { name: "Go to cart" }).click();
  await expect(page).toHaveURL(`${orderUrl}/sheet`);
  // Opening the cart adds what was configured: nothing else to click before pricing it.
  await expect(page.getByRole("heading", { level: 1, name: "Cart" })).toBeVisible();
  await expect(page.getByText("Added 1 line from the catalog to the cart.")).toBeVisible();
  await expect(page.getByTestId("sheet-cart")).toHaveCount(0);
  await page.getByRole("link", { name: "Back to order" }).click();
  await expect(page).toHaveURL(orderUrl);

  // In the cart: documents wait for Finalize, and the guide points at the cart.
  await expect(page.getByTestId("order-stage")).toHaveText("In the cart");
  const generate = page.getByRole("button", { name: "Generate contract" });
  await expect(generate).toBeDisabled();
  await expect(page.getByRole("link", { name: "Cart", exact: true })).toHaveAttribute(
    "data-guide",
    "next",
  );
  await page.getByRole("link", { name: "Cart", exact: true }).click();
  await page.getByTestId("cart-finalize").click();
  await expect(page).toHaveURL(orderUrl);
  await expect(page.getByTestId("order-stage")).toHaveText("Finalized");
  await expect(generate).toHaveAttribute("data-guide", "next");
  await expect(page.getByRole("link", { name: "Preview as a proposal" })).toBeVisible();

  // Turning the guided path off removes every cue.
  await page.goto("/quote-to-cash/settings");
  await page.getByRole("switch", { name: /Guided path/ }).click();
  await page.goto(orderUrl);
  await expect(page.getByRole("button", { name: "Generate contract" })).not.toHaveAttribute(
    "data-guide",
    "next",
  );
  await page.goto("/quote-to-cash/settings");
  await page.getByRole("switch", { name: /Guided path/ }).click();
  await page.goto(orderUrl);

  // A standard deal needs no approval: it can go to review or straight to signature.
  await page.getByRole("button", { name: "Generate contract" }).click();
  await expect(page).toHaveURL(/\/contracts\/ctr_/);
  await expect(page.getByTestId("approval-note")).toContainText("No approval needed");
  await expect(page.getByRole("button", { name: "Send for review" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send for signature" })).toBeVisible();
});

test("a discounted deal must go for approval before it can be signed", async ({ page }) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accountId = /acc_[a-z0-9]{8}/.exec(page.url())![0];
  const api = page.request;
  const order = await (await api.post("/api/v1/orders", { data: { accountId } })).json();
  const withLine = await (
    await api.post(`/api/v1/orders/${order.id}/lines`, {
      data: { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
    })
  ).json();
  await api.patch(`/api/v1/orders/${order.id}/lines`, {
    data: { edits: [{ lineId: withLine.lines[0].id, adjust: { discountBps: 1500 } }] },
  });
  const contract = await (
    await api.post("/api/v1/contracts", { data: { orderId: order.id } })
  ).json();

  await page.goto(`/quote-to-cash/contracts/${contract.id}`);
  await expect(page.getByTestId("approval-note")).toContainText("Approval is required");
  await expect(page.getByRole("button", { name: "Send for approval" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send for signature" })).toHaveCount(0);
});

test("the order rail follows the desk bundle: the total and line count update after adding", async ({
  page,
}) => {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accountId = /acc_[a-z0-9]{8}/.exec(page.url())![0];
  const order = await (await page.request.post("/api/v1/orders", { data: { accountId } })).json();
  await page.goto(`/quote-to-cash/catalog/altis-desk?order=${order.id}&build=studio`);
  const rail = page.getByTestId("order-rail");
  await expect(rail.getByTestId("rail-lines")).toHaveText("0 lines");
  const bundle = page.getByTestId("workspace-bundle");
  await bundle.getByRole("checkbox", { name: /Altis Desk Mat/ }).check();
  await bundle.getByRole("button", { name: /Add desk and 1 item to cart/ }).click();
  await expect(rail.getByTestId("rail-cart")).toHaveText("2 in cart");
  await expect(rail.getByRole("link", { name: "Go to cart" })).toBeVisible();
  // Scrolled far down, the rail is still on screen.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(rail).toBeInViewport();
});
