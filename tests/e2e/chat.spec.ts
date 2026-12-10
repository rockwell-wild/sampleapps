import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";
import { ownVisitor } from "./visitor";

ownVisitor(test);

async function axe(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);
}

const drawer = (p: Page) => p.getByTestId("chat-drawer");
const log = (p: Page) => p.getByTestId("chat-log");

async function openAssistant(page: Page, path = "/quote-to-cash/catalog") {
  await page.goto(path);
  await page.getByTestId("chat-toggle").click();
  await expect(drawer(page)).toBeVisible();
  await expect(page.getByTestId("chat-left")).toContainText("messages left today");
}

/** Send a message and wait for the assistant's turn to finish. */
async function say(page: Page, text: string) {
  const before = await page.getByTestId("chat-user").count();
  await page.getByLabel("Message the assistant").fill(text);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByTestId("chat-user")).toHaveCount(before + 1);
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 15_000 }); // back to idle (Stop gone)
  await expect(page.getByRole("status").filter({ hasText: "Thinking" })).toHaveCount(0);
}

test.describe("assistant drawer", () => {
  test("opens with focus in the input, explains itself, offers prompts, and passes axe", async ({
    page,
  }) => {
    await openAssistant(page);
    await expect(page.getByLabel("Message the assistant")).toBeFocused();
    await expect(page.getByRole("button", { name: "Create a new account" })).toBeVisible();
    await expect(page.getByText(/AI can make mistakes/)).toBeVisible();
    await expect(page.getByText(/confirmation/).first()).toBeVisible();
    await axe(page);
  });

  test("keyboard: Enter sends, Shift+Enter adds a line, Escape closes and returns focus to the toggle", async ({
    page,
  }) => {
    await openAssistant(page);
    const input = page.getByLabel("Message the assistant");
    await input.fill("line one");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("line two");
    expect(await input.inputValue()).toBe("line one\nline two");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("chat-user").first()).toContainText("line one");
    await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 15_000 });
    await page.getByLabel("Message the assistant").focus();
    await page.keyboard.press("Escape");
    await expect(drawer(page)).toBeHidden();
    await expect(page.getByTestId("chat-toggle")).toBeFocused();
  });

  test("the input is capped at 2000 characters and the first request carries only the new message", async ({
    page,
  }) => {
    const bodies: string[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/api/chat")) bodies.push(r.postData() ?? "");
    });
    await openAssistant(page);
    const input = page.getByLabel("Message the assistant");
    await input.fill("x".repeat(2500));
    expect((await input.inputValue()).length).toBe(2000);
    await input.fill("hello assistant");
    await page.keyboard.press("Enter");
    await expect.poll(() => bodies.length).toBe(1);
    // The conversation is held server-side: only the new message and the page the visitor is on are sent.
    expect(Object.keys(JSON.parse(bodies[0]!)).sort()).toEqual(["context", "message"]);
    expect(JSON.parse(bodies[0]!).message).toBe("hello assistant");
    expect(JSON.parse(bodies[0]!).context).toEqual({ route: "/quote-to-cash/catalog" });
  });

  test("nothing is loaded or requested until the assistant is opened, and it only exists in Quote-to-Cash", async ({
    page,
  }) => {
    const chatRequests: string[] = [];
    page.on("request", (r) => {
      if (/\/api\/(chat|v1\/chat)/.test(r.url())) chatRequests.push(r.url());
    });
    await page.goto("/quote-to-cash/catalog");
    await expect(page.getByRole("list", { name: "Products" }).getByRole("listitem")).toHaveCount(
      21,
    );
    expect(chatRequests).toEqual([]);
    await page.getByTestId("chat-toggle").click();
    await expect.poll(() => chatRequests.some((u) => u.includes("/api/v1/chat/status"))).toBe(true);
    await page.goto("/");
    await expect(page.getByTestId("chat-toggle")).toHaveCount(0);
    await page.goto("/family-tree");
    await expect(page.getByTestId("chat-toggle")).toHaveCount(0);
  });

  test("a turn that ends without a closing message still says what happened", async ({ page }) => {
    await openAssistant(page);
    await say(page, "[[silent]] set up a new customer");
    const reply = page.getByTestId("chat-assistant").last();
    await expect(reply).toContainText("Here is where this message got to:");
    await expect(reply).toContainText("Done: Create account:");
    await axe(page);
  });

  test("answers render a safe markdown subset: no raw HTML, images or outside links", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", (d) => {
      errors.push(`dialog: ${d.message()}`);
      void d.dismiss();
    });
    await openAssistant(page);
    await say(page, "[[markdown]] show me the order");
    const md = page.getByTestId("chat-markdown").last();

    await expect(md.locator("strong")).toHaveText("ORD-0001");
    await expect(md.locator("em")).toHaveText("two");
    await expect(md.getByRole("region", { name: "Table" }).getByRole("table")).toBeVisible();
    await expect(md.getByRole("columnheader")).toHaveText(["Product", "Qty", "Net"]);
    await expect(md.getByRole("cell", { name: "$10,368.00" })).toHaveCSS("text-align", "right");
    await expect(md.getByRole("listitem")).toHaveCount(2);
    await expect(md.locator("code")).toHaveText("get_order");
    await expect(md.getByRole("link")).toHaveCount(1);
    await expect(md.getByRole("link", { name: "the order" })).toHaveAttribute(
      "href",
      "/quote-to-cash/orders",
    );
    await expect(md).toContainText("Outside link");
    await expect(md.locator("img")).toHaveCount(0);
    await expect(md).not.toContainText("**");
    expect(errors).toEqual([]);
    await axe(page);
  });

  test("the page makes room for the drawer instead of being covered", async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await openAssistant(page);
    const d = (await drawer(page).boundingBox())!;
    const main = (await page.locator("main#main").boundingBox())!;
    expect(main.x + main.width).toBeLessThanOrEqual(d.x + 1);
  });
});

test.describe("working through the assistant", () => {
  test("create account, order, line and contract; every record comes back as a card with an Open link", async ({
    page,
  }) => {
    await openAssistant(page);
    await say(page, "Create a new account");
    const acct = page
      .getByTestId("chat-card")
      .filter({ has: page.locator('[data-kind="account"], :scope') })
      .first();
    await expect(page.locator('[data-testid="chat-card"][data-kind="account"]')).toHaveCount(1);
    await expect(acct).toContainText("Payment terms");
    await expect(page.getByTestId("chat-tool").first()).toContainText("create_account");

    await say(page, "Create an order");
    await expect(page.locator('[data-testid="chat-card"][data-kind="order"]')).toHaveCount(1);
    await say(page, "Add 120 analytics seats");
    await expect(page.locator('[data-testid="chat-card"][data-kind="order"]')).toHaveCount(2);
    await expect(page.locator('[data-testid="chat-card"][data-kind="order"]').last()).toContainText(
      "1 line",
    );
    await say(page, "Generate the contract");
    const contractCard = page.locator('[data-testid="chat-card"][data-kind="contract"]').last();
    await expect(contractCard).toContainText("Draft");
    await axe(page);

    // the Open link goes to the real record
    await contractCard.getByRole("link", { name: /^Open CTR-/ }).click();
    await expect(page).toHaveURL(/\/quote-to-cash\/contracts\/ctr_/);
    await expect(
      page.locator(".ProseMirror").getByRole("heading", { name: "Master Services Agreement" }),
    ).toBeVisible();
    // the assistant drawer stays open across navigation
    await expect(drawer(page)).toBeVisible();
    await expect(log(page)).toContainText("Generate the contract");
  });

  test("every tool call appears in the API panel as a chatbot call", async ({ page }) => {
    await openAssistant(page);
    await say(page, "Create a new account");
    await page.getByTestId("api-panel-tab").click();
    await page.getByLabel("Source").selectOption("chatbot");
    const row = page.getByTestId("api-event").first();
    await expect(row).toHaveAttribute("data-source", "chatbot");
    await expect(row).toContainText("POST");
    await expect(row).toContainText("/api/v1/accounts");
    await expect(row).toContainText("Chatbot");
    await row.getByRole("button").click();
    await expect(row.getByRole("region", { name: "Response body" })).toContainText("acc_");
    await expect(row.getByTestId("api-request-id")).toHaveText(/^[0-9a-f-]{36}$/);
  });

  test("a contract edit arrives as a tracked suggestion attributed to the Assistant, with a mini redline preview", async ({
    page,
  }) => {
    await openAssistant(page);
    for (const m of [
      "Create a new account",
      "Create an order",
      "Add 120 analytics seats",
      "Generate the contract",
    ])
      await say(page, m);
    await say(page, 'Change "Fees are non-cancellable" to "Fees are cancellable"');
    const card = page.locator('[data-testid="chat-card"][data-kind="contract"]').last();
    const redline = card.getByTestId("chat-redline");
    await expect(redline).toContainText("Fees are non-cancellable");
    await expect(redline.locator("del")).toContainText("Fees are non-cancellable");
    await expect(redline.locator("ins")).toContainText("Fees are cancellable");
    await axe(page);

    await card.getByRole("link", { name: /^Open CTR-/ }).click();
    await expect(page.locator(".ProseMirror ins")).toContainText("Fees are cancellable");
    await expect(page.locator(".ProseMirror del")).toContainText("Fees are non-cancellable");
    const bubble = page.getByTestId("change-bubble").first();
    await expect(bubble).toContainText("Assistant");
    await expect(bubble.getByRole("button", { name: /^Accept/ })).toBeVisible();
  });

  test("signing needs the user's confirmation: the assistant only asks; Confirm signs and the result is a card", async ({
    page,
  }) => {
    await openAssistant(page);
    for (const m of [
      "Create a new account",
      "Create an order",
      "Add 120 analytics seats",
      "Generate the contract",
      "Send it for signature",
    ])
      await say(page, m);
    await say(page, "Sign it as Pat Example");

    const confirm = page.getByTestId("confirm-card");
    await expect(confirm).toContainText("Sign CTR-");
    await expect(confirm).toContainText("Pat Example");
    await expect(confirm).toContainText("SHA-256");
    await expect(page.getByTestId("confirm-status")).toHaveText("Waiting for your confirmation");
    await expect(log(page)).toContainText("confirmation card is waiting");

    // still not signed
    const contracts = async () =>
      (await (await page.request.get("/api/v1/contracts")).json()).data.at(-1);
    expect((await contracts()).status).toBe("approved");
    await axe(page);

    await confirm.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByTestId("confirm-status")).toHaveText("Confirmed");
    await expect(confirm.getByTestId("chat-card")).toContainText("Active");
    const signed = await contracts();
    expect(signed.status).toBe("active");
    // the chatbot-initiated sign call shows in the API panel
    await page.getByTestId("api-panel-tab").click();
    await page.getByLabel("Source").selectOption("chatbot");
    await expect(page.getByTestId("api-event").filter({ hasText: "/sign" })).toHaveCount(1);
    // double click protection: the buttons are gone
    await expect(confirm.getByRole("button", { name: "Confirm" })).toHaveCount(0);
    await axe(page);
  });

  test("inviting a reviewer needs confirmation, then the contract moves to In review", async ({
    page,
  }) => {
    await openAssistant(page);
    for (const m of [
      "Create a new account",
      "Create an order",
      "Add 120 analytics seats",
      "Generate the contract",
    ])
      await say(page, m);
    await say(page, "Show the optional terms");
    await say(page, "Invite Sam Reviewer (sam@example.test)");

    const confirm = page.getByTestId("confirm-card");
    await expect(confirm).toContainText("Invite Sam Reviewer");
    await expect(confirm).toContainText("No email is sent");
    const contract = async () =>
      (await (await page.request.get("/api/v1/contracts")).json()).data.at(-1);
    expect((await contract()).reviewers ?? []).toHaveLength(0);
    await axe(page);

    await confirm.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByTestId("confirm-status")).toHaveText("Confirmed");
    await expect(confirm.getByTestId("chat-card")).toContainText("In Review");
    expect((await contract()).reviewers).toHaveLength(1);
  });

  test("a discount waiting for confirmation locks the order; Confirm waits while a contract exists", async ({
    page,
  }) => {
    await openAssistant(page);
    for (const m of ["Create a new account", "Create an order", "Add 120 analytics seats"])
      await say(page, m);
    await say(page, "Apply a 15% discount");
    const card = page.getByTestId("confirm-card");
    await expect(card).toHaveAttribute("data-status", "pending");

    // The assistant cannot build on it: the contract is refused while the discount waits.
    await say(page, "Generate the contract");
    await expect(log(page)).toContainText("Nothing else can change this order");
    await expect(log(page)).toContainText("Confirm or cancel it first");

    // The visitor generates one in the UI anyway: Confirm explains and stays available.
    const order = (await (await page.request.get("/api/v1/orders")).json()).data.at(-1);
    const made = await (
      await page.request.post("/api/v1/contracts", { data: { orderId: order.id } })
    ).json();
    await card.getByRole("button", { name: "Confirm" }).click();
    await expect(card.getByRole("alert")).toContainText(
      `${made.number} was generated on the current price`,
    );
    await expect(card).toHaveAttribute("data-status", "pending");
    await expect(card.getByRole("button", { name: "Confirm" })).toBeEnabled();
    await axe(page);

    await page.request.delete(`/api/v1/contracts/${made.id}`);
    await card.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByTestId("confirm-status")).toHaveText("Confirmed");
  });

  test("Cancel leaves everything untouched", async ({ page }) => {
    await openAssistant(page);
    for (const m of [
      "Create a new account",
      "Create an order",
      "Add 120 analytics seats",
      "Generate the contract",
      "Send it for signature",
      "Sign it as Pat Example",
    ])
      await say(page, m);
    await page.getByTestId("confirm-card").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("confirm-status")).toHaveText("Cancelled");
    const c = (await (await page.request.get("/api/v1/contracts")).json()).data.at(-1);
    expect(c.status).toBe("approved");
    expect(c.signature ?? null).toBeNull();
  });

  test("tool failures are explained in plain language", async ({ page }) => {
    await openAssistant(page);
    await say(page, "Create an order"); // no account yet in this session
    await expect(log(page).getByTestId("chat-assistant").last()).toContainText("account first");
  });

  test("the conversation survives a reload (kept on the server) and can be cleared", async ({
    page,
  }) => {
    await openAssistant(page);
    await say(page, "Create a new account");
    await page.reload();
    await page.getByTestId("chat-toggle").click();
    await expect(log(page)).toContainText("Create a new account");
    await expect(page.locator('[data-testid="chat-card"][data-kind="account"]')).toHaveCount(1);
    await page.getByRole("button", { name: "Clear conversation" }).click();
    await expect(page.getByTestId("chat-user")).toHaveCount(0);
    await page.reload();
    await page.getByTestId("chat-toggle").click();
    await expect(page.getByTestId("chat-user")).toHaveCount(0);
  });

  test("dark mode passes axe with cards, redline and confirmation on screen", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await openAssistant(page);
    for (const m of [
      "Create a new account",
      "Create an order",
      "Add 120 analytics seats",
      "Generate the contract",
    ])
      await say(page, m);
    await expect(
      page.locator('[data-testid="chat-card"][data-kind="contract"]').last(),
    ).toBeVisible();
    await axe(page);
    await say(page, "Send it for signature");
    await say(page, "Sign it as Pat Example");
    await expect(page.getByTestId("confirm-card")).toBeVisible();
    await axe(page);
  });
});

test.describe("limits and availability are explained, not hidden", () => {
  const fail = (page: Page, status: number, error: object) =>
    page.route("**/api/chat", (route) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ error }) }),
    );

  test("message cap: clear explanation and the input is disabled", async ({ page }) => {
    await fail(page, 429, {
      code: "rate_limited",
      message: "Too many requests.",
      details: { policy: "chatSessionDay" },
    });
    await openAssistant(page);
    await say(page, "hello").catch(() => undefined);
    await expect(page.getByTestId("chat-error")).toContainText("all 30 assistant messages");
    await expect(page.getByLabel("Message the assistant")).toBeDisabled();
    await axe(page);
  });

  test("hourly limit is retryable and does not lock the input", async ({ page }) => {
    await fail(page, 429, {
      code: "rate_limited",
      message: "Too many requests.",
      details: { policy: "chatIpHour" },
    });
    await openAssistant(page);
    await say(page, "hello").catch(() => undefined);
    await expect(page.getByTestId("chat-error")).toContainText("too quickly");
    await expect(page.getByLabel("Message the assistant")).toBeEnabled();
  });

  test("daily budget exhausted", async ({ page }) => {
    await fail(page, 429, {
      code: "budget_exhausted",
      message: "The assistant has reached its daily budget. It resets at midnight UTC.",
    });
    await openAssistant(page);
    await say(page, "hello").catch(() => undefined);
    await expect(page.getByTestId("chat-error")).toContainText("midnight UTC");
    await expect(page.getByLabel("Message the assistant")).toBeDisabled();
  });

  test("bot detected and disabled assistant", async ({ page }) => {
    await fail(page, 403, {
      code: "bot_detected",
      message: "Automated traffic is not allowed here.",
    });
    await openAssistant(page);
    await say(page, "hello").catch(() => undefined);
    await expect(page.getByTestId("chat-error")).toContainText("Automated traffic");
  });

  test("the status endpoint drives a notice when the assistant is switched off or unconfigured", async ({
    page,
  }) => {
    await page.route("**/api/v1/chat/status", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          enabled: true,
          configured: false,
          budget: "ok",
          messagesLeft: 30,
          limits: { maxMessageChars: 2000, messagesPerSession: 30 },
        }),
      }),
    );
    await page.goto("/quote-to-cash/catalog");
    await page.getByTestId("chat-toggle").click();
    await expect(page.getByTestId("chat-notice")).toContainText("not configured");
    await expect(page.getByLabel("Message the assistant")).toBeDisabled();
  });
});
