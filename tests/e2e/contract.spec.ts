import { sendForReview } from "../helpers/contract-ui";
import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";

async function axe(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);
}

/** Account + order with lines via the API (same session cookie as the page), then open the contract. */
async function openNewContract(
  page: Page,
  lines = [{ productId: "marlowe-care", qty: 250, termMonths: 12 }],
) {
  await page.goto("/quote-to-cash/account");
  await expect(page.getByLabel("Company name")).not.toHaveValue("");
  const accounts = await (await page.request.get("/api/v1/accounts")).json();
  const order = await (
    await page.request.post("/api/v1/orders", { data: { accountId: accounts.data.at(-1).id } })
  ).json();
  for (const l of lines) await page.request.post(`/api/v1/orders/${order.id}/lines`, { data: l });
  const contract = await (
    await page.request.post("/api/v1/contracts", { data: { orderId: order.id } })
  ).json();
  await page.goto(`/quote-to-cash/contracts/${contract.id}`);
  await expect(page.locator(".ProseMirror")).toBeVisible();
  return { order, contract };
}

const para = (page: Page, text: string) =>
  page.locator(".ProseMirror p", { hasText: text }).first();

/** Put the caret at the end of a paragraph, however it wraps. */
async function endOfPara(page: Page, paragraphText: string) {
  const loc = para(page, paragraphText);
  const box = (await loc.boundingBox())!;
  await loc.click({ position: { x: box.width - 3, y: box.height - 4 } });
  await page.keyboard.press("End");
}

async function selectFirstWord(page: Page, paragraphText: string) {
  // Click inside the first line (a plain click lands mid-paragraph, and Home then goes to the start of a
  // wrapped line, which differs between machines and fonts).
  await para(page, paragraphText).click({ position: { x: 4, y: 6 } });
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+Control+ArrowRight");
}

test.describe("contract generation", () => {
  test("generates an MSA and order form from the order, with breadcrumb and related records", async ({
    page,
  }) => {
    await page.goto("/quote-to-cash/account");
    await expect(page.getByLabel("Company name")).not.toHaveValue("");
    const accounts = await (await page.request.get("/api/v1/accounts")).json();
    const order = await (
      await page.request.post("/api/v1/orders", { data: { accountId: accounts.data.at(-1).id } })
    ).json();
    await page.request.post(`/api/v1/orders/${order.id}/lines`, {
      data: { productId: "tidewell-growth", qty: 200, termMonths: 36 },
    });
    await page.request.post(`/api/v1/orders/${order.id}/lines`, {
      data: {
        productId: "altis-desk",
        qty: 4,
        termMonths: 0,
        selection: { size: "w150", top: "walnut", frame: "black" },
      },
    });

    await page.goto(`/quote-to-cash/orders/${order.id}`);
    await page.getByRole("button", { name: "Finalize order" }).click();
    await page.getByRole("button", { name: "Generate contract" }).click();
    await page.waitForURL(/\/contracts\/ctr_/);

    const doc = page.locator(".ProseMirror");
    await expect(doc.getByRole("heading", { name: "Master Services Agreement" })).toBeVisible();
    await expect(doc.getByRole("heading", { name: `Order Form ${order.number}` })).toBeVisible();
    await expect(
      doc.getByText("[governing law and venue to be agreed by the parties]"),
    ).toBeVisible();
    // every configured line item is in the table
    await expect(doc.getByRole("cell", { name: /Tidewell Growth Plan \(TW-GROW\)/ })).toBeVisible();
    await expect(doc.getByRole("cell", { name: /Altis Standing Desk \(AL-DESK\)/ })).toBeVisible();
    await expect(doc.getByRole("cell", { name: "Year 1: 100 x" }).first()).toBeVisible();

    await expect(
      page
        .getByRole("navigation", { name: "Breadcrumb" })
        .getByRole("link", { name: order.number }),
    ).toBeVisible();
    const related = page.getByTestId("related-records");
    await expect(related.getByRole("link", { name: order.number })).toBeVisible();
    await expect(
      page.getByTestId("status-stepper").getByRole("listitem").filter({ hasText: "Draft" }),
    ).toHaveAttribute("aria-current", "step");

    // the order now links to its contract, and offers to open it instead of generating another
    await page.goto(`/quote-to-cash/orders/${order.id}`);
    await expect(
      page.getByTestId("related-records").getByRole("link", { name: "CTR-0002", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Generate contract" })).toHaveCount(0);
    await page.getByRole("link", { name: "Open CTR-0002" }).click();
    await page.waitForURL(/\/contracts\/ctr_/);
  });

  test("the contracts list and order are cross-linked", async ({ page }) => {
    const { order } = await openNewContract(page);
    await page
      .getByRole("navigation", { name: "Quote-to-Cash" })
      .getByRole("link", { name: "Contracts" })
      .click();
    await expect(page.getByRole("link", { name: "CTR-0002", exact: true })).toBeVisible();
    await page.goto("/quote-to-cash/account");
    await expect(
      page.getByTestId("related-records").getByRole("link", { name: order.number }),
    ).toBeVisible();
    await expect(
      page.getByTestId("related-records").getByRole("link", { name: "CTR-0002", exact: true }),
    ).toBeVisible();
  });
});

test.describe("redlines", () => {
  test("typing is an attributed, timestamped insertion; replacing is deletion plus insertion", async ({
    page,
  }) => {
    await openNewContract(page);
    await endOfPara(page, "Fees are non-cancellable");
    await page.keyboard.type(" Late fees are waived.");

    const ins = page.locator(".ProseMirror ins");
    await expect(ins).toContainText("Late fees are waived.");
    await expect(ins.first()).toHaveCSS("text-decoration-line", "underline");
    await expect(page.locator(".ProseMirror [title^='You, ']").first()).toBeAttached();

    const bubble = page.getByTestId("change-bubble").first();
    await expect(bubble).toContainText("You");
    await expect(bubble).toContainText("Inserted");
    await expect(bubble).toContainText("Late fees are waived.");

    // replace a word: deletion stays visible, struck through
    await selectFirstWord(page, "Each party will protect");
    await page.keyboard.type("Both");
    const del = page.locator(".ProseMirror del");
    await expect(del).toContainText("Each");
    await expect(del.first()).toHaveCSS("text-decoration-line", "line-through");
    await expect(page.getByTestId("change-bubble").filter({ hasText: "Replaced" })).toContainText(
      "“Each” with “Both”",
    );
  });

  test("bubbles sit next to the text they describe", async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 1000 });
    await openNewContract(page);
    await endOfPara(page, "Fees are non-cancellable");
    await page.keyboard.type(" Aligned.");
    const insTop = (await page.locator(".ProseMirror ins").first().boundingBox())!.y;
    await expect
      .poll(
        async () =>
          Math.abs((await page.getByTestId("change-bubble").first().boundingBox())!.y - insTop),
        { timeout: 5000 },
      )
      .toBeLessThan(60);
  });

  test("sidebar cards never overlap, including with the comment composer and a reply box open", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1400, height: 1100 });
    await openNewContract(page);
    // three nearby changes
    for (const [text, add] of [
      ["Sample Provider", " One."],
      ["Fees are non-cancellable", " Two."],
      ["Each party will protect", " Three."],
    ] as const) {
      await para(page, text).click();
      await page.keyboard.press("Control+End");
      await para(page, text).click();
      await page.keyboard.press("End");
      await page.keyboard.type(add);
    }
    await selectFirstWord(page, "Provider will perform the services");
    await page.getByRole("button", { name: "Add comment" }).click();
    await expect(page.getByTestId("comment-composer")).toBeVisible();

    const noOverlap = async () => {
      const cards = page.locator(
        '[data-testid="change-bubble"], [data-testid="comment-bubble"], [data-testid="comment-composer"]',
      );
      await expect
        .poll(async () => {
          const boxes = (
            await cards.evaluateAll((els) =>
              els.map((e) => e.getBoundingClientRect().toJSON() as { top: number; bottom: number }),
            )
          ).sort((a, b) => a.top - b.top);
          for (let i = 1; i < boxes.length; i++)
            if (boxes[i]!.top < boxes[i - 1]!.bottom - 0.5) return `overlap at ${i}`;
          return "ok";
        })
        .toBe("ok");
    };
    await noOverlap();

    // opening a reply box grows a card; the cards below must move down
    await page
      .getByTestId("change-bubble")
      .first()
      .getByRole("button", { name: /^Reply/ })
      .click();
    await noOverlap();
    // and the composer's own button is actually clickable (not covered)
    await page.getByLabel(/^Comment on/).fill("Not covered");
    await page
      .getByRole("button", { name: "Add comment", exact: true })
      .last()
      .click({ timeout: 5000 });
    await expect(page.getByTestId("comment-bubble")).toContainText("Not covered");
    await noOverlap();
  });

  test("accept makes the text plain; reject restores the original", async ({ page }) => {
    await openNewContract(page);
    await selectFirstWord(page, "Each party will protect");
    await page.keyboard.type("Both");
    await endOfPara(page, "Fees are non-cancellable");
    await page.keyboard.type(" Extra.");
    await expect(page.getByTestId("change-bubble")).toHaveCount(2);

    await page
      .getByTestId("change-bubble")
      .filter({ hasText: "Replaced" })
      .getByRole("button", { name: /^Accept/ })
      .click();
    await expect(page.locator(".ProseMirror del")).toHaveCount(0);
    await expect(para(page, "Both party will protect")).toBeVisible();

    await page
      .getByTestId("change-bubble")
      .filter({ hasText: "Extra." })
      .getByRole("button", { name: /^Reject/ })
      .click();
    await expect(page.locator(".ProseMirror ins")).toHaveCount(0);
    await expect(para(page, "Fees are non-cancellable")).not.toContainText("Extra.");
    await expect(page.getByTestId("change-bubble")).toHaveCount(0);
  });

  test("replying to a change shows the reply in the thread", async ({ page }) => {
    await openNewContract(page);
    await endOfPara(page, "Fees are non-cancellable");
    await page.keyboard.type(" Please confirm.");
    const bubble = page.getByTestId("change-bubble").first();
    await bubble.getByRole("button", { name: /^Reply/ }).click();
    await bubble.getByRole("textbox", { name: "Reply" }).fill("Looks fine to me");
    await bubble.getByRole("button", { name: "Post reply" }).click();
    await expect(bubble).toContainText("Looks fine to me");
    await expect(bubble).toContainText("You");
  });

  test("track changes off edits directly, on tracks again", async ({ page }) => {
    await openNewContract(page);
    await page.getByLabel("Track changes").uncheck();
    await endOfPara(page, "Fees are non-cancellable");
    await page.keyboard.type(" Direct.");
    await expect(page.locator(".ProseMirror ins")).toHaveCount(0);
    await expect(para(page, "Fees are non-cancellable")).toContainText("Direct.");
    await page.getByLabel("Track changes").check();
    await page.keyboard.type(" Tracked.");
    await expect(page.locator(".ProseMirror ins")).toContainText("Tracked.");
  });

  test("undo reverses a tracked change", async ({ page }) => {
    await openNewContract(page);
    await endOfPara(page, "Fees are non-cancellable");
    await page.keyboard.type("XYZ");
    await expect(page.locator(".ProseMirror ins")).toContainText("XYZ");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.locator(".ProseMirror ins")).toHaveCount(0);
  });
});

test.describe("comments", () => {
  test("add a comment on a selection, reply, resolve", async ({ page }) => {
    await openNewContract(page);
    await selectFirstWord(page, "Each party will protect");
    await page.getByRole("button", { name: "Add comment" }).click();
    await page.getByLabel(/^Comment on/).fill("Should this be mutual?");
    await page.getByRole("button", { name: "Add comment", exact: true }).last().click();

    const bubble = page.getByTestId("comment-bubble").first();
    await expect(bubble).toContainText("Should this be mutual?");
    await expect(bubble).toContainText("“Each”");
    await expect(page.locator(".ProseMirror .pm-comment")).toContainText("Each");
    // comments are not tracked changes
    await expect(page.getByTestId("change-bubble")).toHaveCount(0);

    await bubble.getByRole("button", { name: /^Reply/ }).click();
    await bubble.getByRole("textbox", { name: "Reply" }).fill("Yes, already mutual");
    await bubble.getByRole("button", { name: "Post reply" }).click();
    await expect(bubble).toContainText("Yes, already mutual");

    await bubble.getByRole("button", { name: /^Accept/ }).click();
    await expect(page.getByTestId("comment-bubble")).toHaveCount(0);
    await expect(page.getByText("Resolved comments (1)")).toBeVisible();
  });

  test("Add comment is disabled without a selection; Reject deletes the comment", async ({
    page,
  }) => {
    await openNewContract(page);
    await expect(page.getByRole("button", { name: "Add comment" })).toBeDisabled();
    await selectFirstWord(page, "Each party will protect");
    await page.getByRole("button", { name: "Add comment" }).click();
    await page.getByLabel(/^Comment on/).fill("Delete me");
    await page.getByRole("button", { name: "Add comment", exact: true }).last().click();
    await page
      .getByTestId("comment-bubble")
      .getByRole("button", { name: /^Reject/ })
      .click();
    await expect(page.getByTestId("comment-bubble")).toHaveCount(0);
    await expect(page.locator(".ProseMirror .pm-comment")).toHaveCount(0);
  });
});

test.describe("versions and diff", () => {
  test("each save is a version; the diff shows what changed; comments persist", async ({
    page,
  }) => {
    const { contract } = await openNewContract(page);
    await expect(page.getByRole("button", { name: "Save version" })).toBeDisabled(); // nothing to save yet
    await endOfPara(page, "Fees are non-cancellable");
    await page.keyboard.type(" Ninety day dispute window.");
    await selectFirstWord(page, "Each party will protect");
    await page.getByRole("button", { name: "Add comment" }).click();
    await page.getByLabel(/^Comment on/).fill("Persist me");
    await page.getByRole("button", { name: "Add comment", exact: true }).last().click();

    await page.getByLabel("Version note").fill("Added dispute window");
    await page.keyboard.press("Control+s");
    await expect(page.getByText("Saved as version 2.")).toBeVisible();

    const history = page.getByTestId("version-history");
    await expect(history.getByRole("row", { name: /v2/ })).toContainText("Added dispute window");
    await expect(history.getByRole("row", { name: /v2/ })).toContainText("You");
    await expect(page.getByTestId("diff-stats")).toContainText("4 words added");
    await expect(
      page.getByTestId("diff-view").locator("ins").filter({ hasText: "dispute window." }),
    ).toBeVisible();

    // second save
    await endOfPara(page, "Fees are non-cancellable");
    await page.keyboard.type(" More.");
    await page.getByRole("button", { name: "Save version" }).click();
    await expect(page.getByText("Saved as version 3.")).toBeVisible();
    await expect(history.getByRole("row", { name: /v3/ })).toBeVisible();
    await page.getByLabel("Compare").selectOption("1");
    await page.getByLabel("With", { exact: true }).selectOption("3");
    await expect(
      page.getByTestId("diff-view").locator("ins").filter({ hasText: "More." }),
    ).toBeVisible();

    // reload: document, redlines and comment thread all come back from the server
    await page.reload();
    await expect(page.locator(".ProseMirror ins").first()).toContainText(
      "Ninety day dispute window.",
    );
    await expect(page.getByTestId("comment-bubble")).toContainText("Persist me");
    await expect(page.getByTestId("change-bubble").first()).toContainText("You");
    const v1 = await (await page.request.get(`/api/v1/contracts/${contract.id}/versions/1`)).json();
    expect(JSON.stringify(v1.doc)).not.toContain("Ninety day");
  });

  test("changing status requires saving first", async ({ page }) => {
    await openNewContract(page);
    await endOfPara(page, "Fees are non-cancellable");
    await page.keyboard.type(" Edit.");
    await expect(page.getByRole("button", { name: "Send for review" })).toBeDisabled();
    await expect(page.getByText("Save a version before changing status.")).toBeVisible();
    await page.getByRole("button", { name: "Save version" }).click();
    await expect(page.getByRole("button", { name: "Send for review" })).toBeEnabled();
  });
});

test.describe("state machine and locking", () => {
  test("Draft to In Review to Approved; approval blocked by pending changes; approved is read-only", async ({
    page,
  }) => {
    await openNewContract(page);
    const stepper = page.getByTestId("status-stepper");
    await endOfPara(page, "Fees are non-cancellable");
    await page.keyboard.type(" Pending.");
    await page.getByRole("button", { name: "Save version" }).click();
    await expect(page.getByText("Saved as version 2.")).toBeVisible();

    await sendForReview(page);
    await expect(stepper.getByRole("listitem").filter({ hasText: "In Review" })).toHaveAttribute(
      "aria-current",
      "step",
    );

    await page.getByRole("button", { name: "Approve" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "Resolve all 1 tracked change before approving" }),
    ).toBeVisible();

    // accept it, save, approve
    await page
      .getByTestId("change-bubble")
      .getByRole("button", { name: /^Accept/ })
      .click();
    await page.getByRole("button", { name: "Save version" }).click();
    await expect(page.getByText("Saved as version 3.")).toBeVisible();
    await page.getByRole("button", { name: "Approve" }).click();
    await expect(stepper.getByRole("listitem").filter({ hasText: "Approved" })).toHaveAttribute(
      "aria-current",
      "step",
    );

    // read-only: typing does nothing, controls disabled
    await expect(page.getByTestId("contract-editor")).toHaveAttribute("data-editable", "false");
    await expect(page.getByText(/Approved. The document is read-only/)).toBeVisible();
    await expect(page.getByRole("toolbar", { name: "Document tools" })).toBeHidden();
    const before = await page.locator(".ProseMirror").innerText();
    await para(page, "Fees are non-cancellable").click();
    await page.keyboard.type("SHOULD NOT APPEAR");
    expect(await page.locator(".ProseMirror").innerText()).toBe(before);

    // reopen for review makes it editable again
    await page.getByRole("button", { name: "Reopen for review" }).click();
    await expect(page.getByTestId("contract-editor")).toHaveAttribute("data-editable", "true");
    await expect(page.getByText(/Approved by You/)).toBeVisible(); // status history keeps the approval
  });
});

test.describe("accessibility", () => {
  test("contract page passes axe with redlines, comments and bubbles present", async ({ page }) => {
    await openNewContract(page);
    await endOfPara(page, "Fees are non-cancellable");
    await page.keyboard.type(" A11y.");
    await selectFirstWord(page, "Each party will protect");
    await page.getByRole("button", { name: "Add comment" }).click();
    await page.getByLabel(/^Comment on/).fill("Check contrast");
    await page.getByRole("button", { name: "Add comment", exact: true }).last().click();
    await page.getByRole("button", { name: "Save version" }).click();
    await expect(page.getByText("Saved as version 2.")).toBeVisible();
    await axe(page);
  });

  test("dark mode: redline and comment colors still meet contrast (axe)", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" }); // no colour transitions mid-scan
    await openNewContract(page);
    await endOfPara(page, "Fees are non-cancellable");
    await page.keyboard.type(" Dark.");
    await selectFirstWord(page, "Each party will protect");
    await page.keyboard.type("Both");
    await selectFirstWord(page, "Provider will perform the services");
    await page.getByRole("button", { name: "Add comment" }).click();
    await page.getByLabel(/^Comment on/).fill("Dark comment");
    await page.getByRole("button", { name: "Add comment", exact: true }).last().click();
    await expect(page.locator(".ProseMirror del")).toBeVisible();
    await axe(page);
  });

  test("the editor and every action are reachable by keyboard", async ({ page }) => {
    await openNewContract(page);
    await page.getByRole("textbox", { name: "Contract document" }).focus();
    await expect(page.getByRole("textbox", { name: "Contract document" })).toBeFocused();
    await page.keyboard.press("Control+Home");
    await page.keyboard.type("Hello ");
    await expect(page.locator(".ProseMirror ins")).toContainText("Hello");
    const bubble = page.getByTestId("change-bubble").first();
    await bubble.getByRole("button", { name: /^Accept/ }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("change-bubble")).toHaveCount(0);
  });
});

test.describe("optional terms picklist", () => {
  async function orderPage(page: Page) {
    await page.goto("/quote-to-cash/account");
    await expect(page.getByLabel("Company name")).not.toHaveValue("");
    const accounts = await (await page.request.get("/api/v1/accounts")).json();
    const order = await (
      await page.request.post("/api/v1/orders", { data: { accountId: accounts.data.at(-1).id } })
    ).json();
    await page.request.post(`/api/v1/orders/${order.id}/lines`, {
      data: { productId: "marlowe-care", qty: 250, termMonths: 12 },
    });
    await page.goto(`/quote-to-cash/orders/${order.id}`);
    await page.getByRole("button", { name: "Finalize order" }).click();
  }

  test("chosen terms appear in the generated document, others do not", async ({ page }) => {
    await orderPage(page);
    await page
      .getByTestId("terms-picker")
      .getByRole("button", { name: /Optional contract terms/ })
      .click();
    await page.getByRole("checkbox", { name: /Service Levels/ }).check();
    await page.getByRole("checkbox", { name: /Insurance/ }).check();
    await expect(page.getByTestId("terms-count")).toHaveText("2 selected");
    await page.getByRole("button", { name: "Generate contract" }).click();
    await page.waitForURL(/\/contracts\/ctr_/);
    const doc = page.locator(".ProseMirror");
    await expect(doc.getByRole("heading", { name: /Service Levels/ })).toBeVisible();
    await expect(doc.getByRole("heading", { name: /Insurance/ })).toBeVisible();
    await expect(doc.getByRole("heading", { name: /Publicity/ })).toHaveCount(0);
    await axe(page);
  });

  test("dark mode: generated document with terms passes axe", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await orderPage(page);
    await page
      .getByTestId("terms-picker")
      .getByRole("button", { name: /Optional contract terms/ })
      .click();
    await page.getByRole("checkbox", { name: /Service Levels/ }).check();
    await page.getByRole("button", { name: "Generate contract" }).click();
    await page.waitForURL(/\/contracts\/ctr_/);
    await expect(
      page.locator(".ProseMirror").getByRole("heading", { name: /Service Levels/ }),
    ).toBeVisible();
    await axe(page);
  });

  test("picker passes axe when open", async ({ page }) => {
    await orderPage(page);
    await page
      .getByTestId("terms-picker")
      .getByRole("button", { name: /Optional contract terms/ })
      .click();
    await axe(page);
  });
});

test.describe("review invites", () => {
  test("invite a reviewer: email preview, shareable link, and the link opens as that reviewer who can approve", async ({
    page,
  }) => {
    await openNewContract(page);
    await page.getByRole("button", { name: "Send for review" }).click();
    const dialog = page.getByRole("dialog", { name: /for review/ });
    await dialog.getByLabel("Reviewer name").fill("Rae Reviewer");
    await dialog.getByLabel("Reviewer email").fill("rae@example.com");
    await dialog.getByLabel("Message (optional)").fill("Please check the fees.");
    const preview = dialog.getByTestId("email-preview");
    await expect(preview).toContainText("Rae Reviewer <rae@example.com>");
    await expect(preview).toContainText("Please check the fees.");
    await expect(preview).toContainText("not actually sent");
    await axe(page);

    // validation
    await dialog.getByLabel("Reviewer email").fill("nope");
    await dialog.getByRole("button", { name: "Send invite" }).click();
    await expect(dialog.getByText("Enter a valid email address")).toBeVisible();
    await dialog.getByLabel("Reviewer email").fill("rae@example.com");
    await dialog.getByRole("button", { name: "Send invite" }).click();

    const list = dialog.getByTestId("reviewer-list");
    await expect(list).toContainText("Rae Reviewer");
    await expect(list).toContainText(/\/quote-to-cash\/contracts\/ctr_\w+\?reviewer=rev_\w+/);
    await axe(page);
    await dialog.getByRole("link", { name: "Open as Rae Reviewer" }).click();

    // opened as the reviewer, who approves under their own name
    await expect(page.getByTestId("reviewer-banner")).toContainText("Rae Reviewer");
    await expect(
      page.getByTestId("status-stepper").getByRole("listitem").filter({ hasText: "In Review" }),
    ).toHaveAttribute("aria-current", "step");
    await page.getByRole("button", { name: "Approve" }).click();
    await expect(page.getByText("Approved. The document is read-only")).toBeVisible();
    await expect(page.getByText(/Approved\s+by Rae Reviewer/)).toBeVisible();
    await expect(page.getByTestId("audit-trail")).toContainText("Reviewer invited");
  });

  test("invited reviewers can be added again while in review", async ({ page }) => {
    await openNewContract(page);
    await sendForReview(page);
    await page.getByRole("button", { name: "Invite reviewer" }).click();
    const dialog = page.getByRole("dialog", { name: /for review/ });
    await expect(dialog.getByTestId("reviewer-list")).toContainText("rae@example.com");
    await dialog.getByLabel("Reviewer name").fill("Sam Second");
    await dialog.getByLabel("Reviewer email").fill("rae@example.com");
    await dialog.getByRole("button", { name: "Invite another reviewer" }).click();
    await expect(dialog.getByRole("alert")).toContainText("already invited");
  });
});
