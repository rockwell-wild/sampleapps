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

const para = (page: Page, text: string) =>
  page.locator(".ProseMirror p", { hasText: text }).first();

/** Opens the account page (which seeds the sample history) and returns the seeded active contract's id. */
async function seeded(page: Page) {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const list = await (await page.request.get("/api/v1/contracts")).json();
  const c = list.data.find((x: { number: string }) => x.number === "CTR-0001");
  expect(c.status).toBe("active");
  return { contractId: c.id as string };
}

/** Draft contract for the visitor's own account, via the API. */
async function ownDraftContract(page: Page) {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const order = await (
    await page.request.post("/api/v1/orders", { data: { accountId: accounts.data.at(-1).id } })
  ).json();
  await page.request.post(`/api/v1/orders/${order.id}/lines`, {
    data: { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
  });
  await page.request.post(`/api/v1/orders/${order.id}/lines`, {
    data: { productId: "gateway-hub", qty: 2, termMonths: 0 },
  });
  const contract = await (
    await page.request.post("/api/v1/contracts", { data: { orderId: order.id } })
  ).json();
  await page.goto(`/quote-to-cash/contracts/${contract.id}`);
  await expect(page.locator(".ProseMirror")).toBeVisible();
  return { order, contract };
}

async function reviewAndApprove(page: Page) {
  await sendForReview(page);
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("button", { name: "Sign", exact: true })).toBeVisible();
}

async function signWith(page: Page, name = "Pat Example") {
  await page.getByRole("button", { name: "Sign", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Type your full name").fill(name);
  await drawSignature(page, dialog);
  await dialog.getByLabel(/I have read this document/).check();
  await dialog.getByRole("button", { name: "Sign contract" }).click();
  await expect(page.getByTestId("signature-panel")).toBeVisible();
  // Focus is not lost to the page when the dialog and the Sign button go (review finding P2-15).
  await expect(page.getByRole("heading", { name: "Signature" })).toBeFocused();
  await expect(page.getByTestId("signed-notice")).toHaveText(
    `Signed by ${name}. The contract is now active.`,
  );
  await expect(page.locator("dialog[open]")).toHaveCount(0);
}

test.describe("click to sign", () => {
  test("sign dialog shows the audit block; signing locks the contract, activates the order and creates assets", async ({
    page,
  }) => {
    const { order, contract } = await ownDraftContract(page);
    await reviewAndApprove(page);

    await page.getByRole("button", { name: "Sign", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /Sign CTR-0002/ });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Sign contract" })).toBeDisabled();

    // audit block: fictional IP and UA, timestamp, and the SHA-256 of the final content
    await expect(dialog.getByTestId("audit-ip")).toHaveText(/^(203\.0\.113|198\.51\.100)\.\d+$/);
    await expect(dialog.getByTestId("audit-ua")).toContainText("fictional");
    await expect(dialog.getByTestId("audit-time")).not.toBeEmpty();
    await expect(dialog.getByTestId("audit-hash")).toHaveText(/^[0-9a-f]{64}$/);
    const hash = (await dialog.getByTestId("audit-hash").textContent())!;
    await axe(page);

    // validation: name and consent are both required
    await dialog.getByLabel("Type your full name").fill("P");
    await dialog.getByLabel("Type your full name").blur();
    await expect(dialog.getByText("Type your full name to sign")).toBeVisible();
    await dialog.getByLabel("Type your full name").fill("Pat Example");
    await expect(dialog.getByRole("button", { name: "Sign contract" })).toBeDisabled();
    await dialog.getByLabel(/I have read this document/).check();
    await expect(dialog.getByRole("button", { name: "Sign contract" })).toBeDisabled(); // nothing drawn yet
    await drawSignature(page, dialog);
    await expect(dialog.getByRole("button", { name: "Sign contract" })).toBeEnabled();
    await dialog.getByRole("button", { name: "Sign contract" }).click();

    // signed and active, document locked, audit recorded
    const stepper = page.getByTestId("status-stepper");
    await expect(stepper.getByRole("listitem").filter({ hasText: "Active" })).toHaveAttribute(
      "aria-current",
      "step",
    );
    await expect(page.getByTestId("sig-name")).toHaveText("Pat Example");
    await expect(page.getByTestId("sig-drawn")).toBeVisible();
    await expect(page.getByTestId("sig-mark-hash")).toHaveText(/^[0-9a-f]{64}$/);
    await expect(page.getByTestId("sig-hash")).toHaveText(hash); // exactly what the signer saw
    await expect(page.getByText(/and locked. Edits are no longer possible/)).toBeVisible();
    await expect(page.getByTestId("contract-editor")).toHaveAttribute("data-editable", "false");
    await expect(page.getByRole("toolbar", { name: "Document tools" })).toBeHidden();
    const trail = page.getByTestId("audit-trail");
    await expect(trail).toContainText("Signed");
    await expect(trail).toContainText("Order activated and assets created");
    await axe(page);

    // order is active and the assets exist, linked back
    const o = await (await page.request.get(`/api/v1/orders/${order.id}`)).json();
    expect(o).toMatchObject({ status: "active", contractId: contract.id });
    await page.goto("/quote-to-cash/assets");
    await expect(
      page.getByTestId("assets-table").getByRole("row", { name: /Pinecrest Analytics Seat/ }),
    ).toHaveCount(2); // seeded + new
    await expect(
      page.getByTestId("assets-table").getByRole("row", { name: /Gateway Hub/ }),
    ).toHaveCount(2);
    await axe(page);
  });

  test("Escape closes the dialog without signing; focus is inside the dialog", async ({ page }) => {
    await ownDraftContract(page);
    await reviewAndApprove(page);
    await page.getByRole("button", { name: "Sign", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Type your full name")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("signature-panel")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Sign", exact: true })).toBeVisible();
  });

  test("a changed document is refused: the signer must review again", async ({ page }) => {
    const { contract } = await ownDraftContract(page);
    await reviewAndApprove(page);
    await page.getByRole("button", { name: "Sign", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByTestId("audit-hash")).toHaveText(/^[0-9a-f]{64}$/);
    // forge a hash the server will not accept
    const res = await page.request.post(`/api/v1/contracts/${contract.id}/sign`, {
      data: { typedName: "Pat Example", consent: true, documentHash: "0".repeat(64) },
    });
    expect(res.status()).toBe(409);
    expect((await res.json()).error.code).toBe("hash_mismatch");
  });
});

test.describe("seeded history", () => {
  test("a new session has a signed contract part-way through its term, with assets and an audit trail", async ({
    page,
  }) => {
    const { contractId } = await seeded(page);
    await page.goto(`/quote-to-cash/contracts/${contractId}`);
    await expect(page.getByTestId("signature-panel")).toBeVisible();
    await expect(page.getByTestId("audit-trail")).toContainText("Signed");
    await page.goto("/quote-to-cash/assets");
    await expect(page.getByTestId("assets-table").getByRole("row")).toHaveCount(5); // header + 4
    await page.goto("/quote-to-cash/amendments");
    await expect(page.getByText("No amendments yet")).toBeVisible();
  });
});

test.describe("amend line items", () => {
  test("see the asset ledger, build changes, see the prorated delta, sign, and watch the assets change", async ({
    page,
  }) => {
    const { contractId } = await seeded(page);
    await page.goto(`/quote-to-cash/contracts/${contractId}`);
    await page.getByRole("button", { name: "Amend", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /Amend CTR-0001/ });
    await axe(page);
    await dialog.getByLabel(/Amend line items/).check();
    await dialog.getByRole("button", { name: "Start amendment" }).click();
    await page.waitForURL(/\/amendments\/amd_/);

    // the ledger shows what has been sold
    const ledger = page.getByTestId("ledger");
    await expect(ledger.getByRole("row")).toHaveCount(5);
    await expect(ledger.getByRole("row", { name: /Fernvale Platform/ })).toContainText(
      "Edition: Professional",
    );
    await expect(page.getByText("No changes yet")).toBeVisible();

    // remove a subscription: prorated credit, not the full amount
    await page.getByRole("button", { name: "Remove Pinecrest Analytics Seat" }).click();
    const delta = page.getByTestId("delta-summary");
    await expect(delta.getByRole("table", { name: "Items removed" })).toBeVisible();
    await expect(delta.getByText(/\d+ of \d+ days/)).toBeVisible();
    const total1 = await page.getByTestId("delta-total").textContent();
    expect(total1).toMatch(/^-[$€£]/); // a credit
    // a later effective date leaves less term to credit
    await page
      .getByLabel("Effective date")
      .fill(new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10));
    const total2 = await page.getByTestId("delta-total").textContent();
    expect(total2).not.toBe(total1);
    await page.getByLabel("Effective date").fill(new Date().toISOString().slice(0, 10));

    // change a quantity
    await page.getByRole("button", { name: "Change quantity of Gateway Hub" }).click();
    await page.getByLabel("New quantity").fill("6");
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(delta.getByRole("table", { name: "Items changed" })).toContainText(
      "Increase from 4 to 6",
    );
    await expect(delta.getByRole("table", { name: "Items changed" })).toContainText("Not prorated"); // hardware

    // hardware cannot be removed (no Remove button offered), and an invalid combination is explained
    await expect(page.getByRole("button", { name: "Remove Gateway Hub" })).toHaveCount(0);

    // upgrade the platform configuration (rules still apply)
    await page.getByRole("button", { name: "Upgrade Fernvale Platform" }).click();
    await page.getByLabel(/^Enterprise/).check();
    await page.getByRole("button", { name: "Apply upgrade" }).click();
    await expect(delta.getByRole("table", { name: "Items changed" })).toContainText(
      "Upgrade configuration",
    );

    // add a co-termed item
    await page.getByLabel("Product").selectOption("pinecrest-workflow");
    await page.getByLabel("Quantity", { exact: true }).fill("10");
    await page.getByRole("button", { name: "Add to amendment" }).click();
    const added = delta.getByRole("table", { name: "Items added" });
    await expect(added).toContainText("co-termed to");
    await expect(added).toContainText(/\d+ (of 365 days|days at the annual \(365-day\) rate)/);
    await axe(page);

    // generate the amendment document
    await page.getByRole("button", { name: "Create amendment document" }).click();
    await page.waitForURL(/\/contracts\/ctr_/);
    await expect(page.getByTestId("amendment-banner")).toContainText("Amendment to");
    const doc = page.locator(".ProseMirror");
    await expect(doc.getByRole("heading", { name: /^Amendment AMD-0001$/ })).toBeVisible();
    await expect(doc.getByRole("heading", { name: "Items removed" })).toBeVisible();
    await expect(doc.getByText(/Co-term: items added by this Amendment end on/)).toBeVisible();

    // same review and sign flow
    await reviewAndApprove(page);
    await signWith(page, "Pat Example");

    // assets changed: removed, quantity changed, new co-termed asset
    await page.goto("/quote-to-cash/assets");
    const table = page.getByTestId("assets-table");
    await expect(table.getByRole("row", { name: /Pinecrest Analytics Seat/ })).toContainText(
      "Removed",
    );
    await expect(table.getByRole("row", { name: /Pinecrest Workflow Seat/ })).toContainText(
      "Active",
    );
    await expect(table.getByRole("row", { name: /Gateway Hub/ })).toContainText("6");
    await table
      .getByRole("row", { name: /Gateway Hub/ })
      .getByRole("link")
      .click();
    await expect(page.getByTestId("asset-revisions")).toContainText("Quantity 4 to 6");
    // cross-linked back to the amendment and the contract
    const related = page.getByTestId("related-records");
    await expect(related.getByRole("link", { name: "AMD-0001" })).toBeVisible();
    await expect(related.getByRole("link", { name: "CTR-0001", exact: true })).toBeVisible();
    await axe(page);

    // amendments list shows it applied
    await page.goto("/quote-to-cash/amendments");
    await expect(page.getByRole("row", { name: /AMD-0001/ })).toContainText("Applied");
  });

  test("invalid changes are explained and cannot be saved", async ({ page }) => {
    const { contractId } = await seeded(page);
    await page.goto(`/quote-to-cash/contracts/${contractId}`);
    await page.getByRole("button", { name: "Amend", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Start amendment" }).click();
    await page.waitForURL(/\/amendments\/amd_/);
    await page.getByRole("button", { name: "Change quantity of Pinecrest Analytics Seat" }).click();
    await page.getByLabel("New quantity").fill("999999");
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByTestId("delta-errors")).toContainText("Quantity must be a whole number");
    await expect(page.getByRole("button", { name: "Create amendment document" })).toBeDisabled();
    await page.getByRole("button", { name: "Undo change to Pinecrest Analytics Seat" }).click();
    await expect(page.getByTestId("delta-errors")).toHaveCount(0);
  });

  test("only one open amendment at a time", async ({ page }) => {
    const { contractId } = await seeded(page);
    await page.goto(`/quote-to-cash/contracts/${contractId}`);
    await page.getByRole("button", { name: "Amend", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Start amendment" }).click();
    await page.waitForURL(/\/amendments\/amd_/);
    await page.goto(`/quote-to-cash/contracts/${contractId}`);
    await page.getByRole("button", { name: "Amend", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Start amendment" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "Finish or sign the open amendment first" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Continue the open amendment" })).toBeVisible();
  });
});

test.describe("amend contract terms", () => {
  test("opens the editor on a copy of the signed document; edits are redlines against it; signing leaves the parent untouched", async ({
    page,
  }) => {
    const { contractId } = await seeded(page);
    await page.goto(`/quote-to-cash/contracts/${contractId}`);
    await page.getByRole("button", { name: "Amend", exact: true }).click();
    await page
      .getByRole("dialog")
      .getByLabel(/Amend contract terms/)
      .check();
    await page.getByRole("dialog").getByRole("button", { name: "Start amendment" }).click();
    await page.waitForURL(/\/contracts\/ctr_/);

    await expect(page.getByTestId("amendment-banner")).toContainText(
      "redlines against the signed text",
    );
    await expect(page.getByTestId("contract-editor")).toHaveAttribute("data-editable", "true");
    await expect(page.locator(".ProseMirror ins, .ProseMirror del")).toHaveCount(0); // starts identical to the signed version

    await para(page, "Fees are non-cancellable").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" Disputes within 30 days.");
    await expect(page.locator(".ProseMirror ins")).toContainText("Disputes within 30 days.");
    await expect(page.getByTestId("change-bubble").first()).toContainText("Inserted");
    await page
      .getByTestId("change-bubble")
      .first()
      .getByRole("button", { name: /^Accept/ })
      .click();
    await page.getByRole("button", { name: "Save version" }).click();
    await expect(page.getByText(/Saved as version 2\./)).toBeVisible();

    // the diff against the signed copy (v1) shows the change
    await expect(page.getByTestId("diff-view")).toContainText("Disputes");
    await expect(page.getByTestId("diff-view")).toContainText("within 30 days.");
    await expect(page.getByTestId("diff-view").locator("ins").first()).toBeVisible();

    await reviewAndApprove(page);
    await signWith(page);
    await expect(page.getByText(/Disputes within 30 days\./)).toBeVisible();

    // the original signed contract is unchanged, and links to its amendment
    await page.goto(`/quote-to-cash/contracts/${contractId}`);
    await expect(page.getByText("Disputes within 30 days.")).toHaveCount(0);
    await expect(
      page.getByTestId("related-records").getByRole("link", { name: "AMD-0001" }),
    ).toBeVisible();
    await expect(page.getByTestId("related-records").getByText("Amended by")).toBeVisible();
    await page.goto("/quote-to-cash/amendments");
    await expect(page.getByRole("row", { name: /AMD-0001/ })).toContainText("Contract terms");
    await axe(page);
  });
});

test.describe("related records across the chain", () => {
  test("account, order, contract, assets and amendments link to each other", async ({ page }) => {
    const { contractId } = await seeded(page);
    // start an amendment so every record type exists
    await page.goto(`/quote-to-cash/contracts/${contractId}`);
    await page.getByRole("button", { name: "Amend", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Start amendment" }).click();
    await page.waitForURL(/\/amendments\/amd_/);

    await page.goto(`/quote-to-cash/contracts/${contractId}`);
    const rel = page.getByTestId("related-records");
    await expect(rel.getByRole("link", { name: /^ORD-0001$/ })).toBeVisible();
    await expect(rel.getByRole("link", { name: "AMD-0001" })).toBeVisible();
    await expect(rel.getByRole("link", { name: /AST-0001/ })).toBeVisible();

    await rel.getByRole("link", { name: /AST-0001/ }).click();
    await expect(page.getByRole("heading", { level: 1 }).first()).toContainText("AST-0001");
    await page
      .getByTestId("related-records")
      .getByRole("link", { name: "CTR-0001", exact: true })
      .click();
    await expect(page.getByRole("heading", { level: 1 }).first()).toContainText(
      "Contract CTR-0001",
    );
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("CTR-0001");
  });
});

test.describe("typed signature", () => {
  test("keyboard users can sign with their typed name instead of drawing", async ({ page }) => {
    await ownDraftContract(page);
    await reviewAndApprove(page);
    await page.getByRole("button", { name: "Sign", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Type your full name").fill("Kit Keyboard");
    await dialog.getByLabel("Use my typed name").check();
    await expect(dialog.getByTestId("typed-signature")).toHaveText("Kit Keyboard");
    await dialog.getByLabel(/I have read this document/).check();
    await dialog.getByRole("button", { name: "Sign contract" }).click();
    await expect(page.getByTestId("signature-panel")).toBeVisible();
    await expect(page.getByTestId("sig-drawn")).toHaveCount(0);
    await expect(page.getByTestId("sig-mark-hash")).toHaveCount(0);
  });
});
