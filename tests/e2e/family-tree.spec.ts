import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const MARKER = "ZZ-PRIVATE-MARKER-9137";

async function open(page: Page) {
  await page.goto("/family-tree");
  await expect(page.getByTestId("tree-svg")).toHaveAttribute("data-people", /^[1-9]/);
}
const summary = (page: Page) => page.getByTestId("tree-summary");
const peopleShown = async (page: Page) =>
  Number(await page.getByTestId("tree-svg").getAttribute("data-people"));

test.describe("Family Tree Builder", () => {
  test("shows the sample family, privacy notices, and never sets a cookie", async ({
    page,
    context,
  }) => {
    await open(page);
    await expect(
      page.getByRole("heading", { level: 1, name: "Family Tree Builder" }),
    ).toBeVisible();
    await expect(page.getByTestId("sample-badge")).toContainText("fictional family");
    await expect(
      page.getByRole("heading", { name: "Your data stays in your browser" }),
    ).toBeVisible();
    await expect(page.getByTestId("sensitive-notice")).toContainText(
      "do not enter sensitive personal information",
    );
    await expect(page.getByRole("button", { name: "Clear all my data" })).toBeVisible();
    await expect(
      page.getByText("Sample app with fictional data. Not affiliated with any employer or vendor."),
    ).toBeVisible();
    await expect(summary(page)).toContainText("Centered on Pell Quillfeather");
    expect(await context.cookies()).toEqual([]);
  });

  test("responds with a CSP that only allows the page's own origin to be contacted", async ({
    request,
  }) => {
    const res = await request.get("/family-tree");
    const csp = res.headers()["content-security-policy"] ?? "";
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("form-action 'self'");
    // Violation reports would leave the browser: the Family Tree's policy names no report endpoint.
    expect(csp).not.toMatch(/report-(uri|to)/);
    expect(res.headers()["referrer-policy"]).toBe("no-referrer");
  });

  test("prints the tree as an image (no HTML is built from names), without a request or a violation", async ({
    page,
  }) => {
    const sent: string[] = [];
    const violations: string[] = [];
    await page.addInitScript(() => {
      const w = window as unknown as { __printed: number };
      w.__printed = 0;
      window.print = () => {
        w.__printed++;
      };
    });
    await open(page);
    page.on("request", (r) => sent.push(`${r.url()} ${r.postData() ?? ""}`));
    page.on("console", (m) => {
      if (/content security policy/i.test(m.text())) violations.push(m.text());
    });
    // A name that would be markup if it were ever parsed as HTML.
    await page.getByRole("button", { name: "Add person" }).click();
    await page
      .getByLabel("Given name(s)")
      .first()
      .fill(`<img src=x onerror="window.__xss=1">${MARKER}`);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Saved.")).toBeVisible();

    await page.getByRole("button", { name: "Print / PDF" }).click();
    const sheet = page.locator("img#print-sheet");
    await expect(sheet).toHaveAttribute("src", /^blob:/);
    await expect(sheet).toHaveAttribute("alt", /^Family tree/);
    await expect
      .poll(() => sheet.evaluate((i: HTMLImageElement) => i.naturalWidth))
      .toBeGreaterThan(0);
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __printed: number }).__printed))
      .toBe(1);
    expect(
      await page.evaluate(() => (window as unknown as { __xss?: number }).__xss),
    ).toBeUndefined();

    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await expect(sheet).toHaveCount(0);
    // The page's own prefetches and analytics may run meanwhile; none of them carries the tree.
    expect(sent.filter((r) => decodeURIComponent(r).includes(MARKER))).toEqual([]);
    expect(violations).toEqual([]);
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`passes axe in ${scheme} mode (tree, panel and tabs)`, async ({ browser }) => {
      const ctx = await browser.newContext({ colorScheme: scheme, reducedMotion: "reduce" });
      const page = await ctx.newPage();
      await open(page);
      await page.locator("#card-pell").click();
      for (const tab of ["Person", "People", "Relationship", "Checks"]) {
        await page.getByRole("tab", { name: new RegExp(`^${tab}`) }).click();
        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(results.violations, `${tab} tab`).toEqual([]);
      }
      await ctx.close();
    });
  }

  test("nothing a visitor types is sent anywhere, it is stored locally, and survives a reload", async ({
    page,
    context,
  }) => {
    const requests: Array<{ method: string; url: string; body: string; headers: string }> = [];
    page.on("request", (r) =>
      requests.push({
        method: r.method(),
        url: r.url(),
        body: r.postData() ?? "",
        headers: JSON.stringify(r.headers()),
      }),
    );
    await open(page);
    const before = requests.length;

    await page.getByRole("button", { name: "Add person" }).click();
    await page.getByLabel("Given name(s)").first().fill(MARKER);
    await page.getByLabel("Notes", { exact: true }).fill(`${MARKER} note`);
    await page.getByLabel("Place").first().fill(`${MARKER} place`);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Saved.")).toBeVisible();
    await page.getByRole("tab", { name: "People" }).click();
    await page.getByRole("searchbox", { name: "Search people" }).fill(MARKER);
    await expect(page.getByRole("button", { name: MARKER, exact: true })).toBeVisible();
    // Wait for the debounced IndexedDB write to land: the stored tree holds what was typed.
    await expect
      .poll(async () =>
        page.evaluate(async (marker) => {
          // never open (and so create) the database before the app has
          if (!(await indexedDB.databases()).some((d) => d.name === "family-tree-demo"))
            return false;
          return new Promise<boolean>((resolve) => {
            const req = indexedDB.open("family-tree-demo");
            req.onerror = () => resolve(false);
            req.onsuccess = () => {
              const db = req.result;
              if (!db.objectStoreNames.contains("tree")) return (db.close(), resolve(false));
              const get = db.transaction("tree").objectStore("tree").get("current");
              get.onerror = () => (db.close(), resolve(false));
              get.onsuccess = () => {
                db.close();
                resolve(JSON.stringify(get.result ?? null).includes(`${marker} note`));
              };
            };
          });
        }, MARKER),
      )
      .toBe(true);

    const after = requests.slice(before);
    expect(after.filter((r) => r.method !== "GET" && !r.url.includes("/_vercel/"))).toEqual([]);
    for (const r of requests) {
      expect(r.url).not.toContain(MARKER);
      expect(r.body).not.toContain(MARKER);
      expect(r.headers).not.toContain(MARKER);
      expect(new URL(r.url).origin).toBe(new URL(page.url()).origin);
    }
    expect(await context.cookies()).toEqual([]);
    expect(page.url()).not.toContain(MARKER);
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);

    await page.reload();
    await expect(page.getByTestId("tree-svg")).toHaveAttribute("data-people", /^[1-9]/);
    await page.getByRole("tab", { name: "People" }).click();
    await page.getByRole("searchbox", { name: "Search people" }).fill(MARKER);
    await expect(page.getByRole("button", { name: MARKER, exact: true })).toBeVisible();
  });

  test("Clear all my data deletes the database and the next load starts from the sample", async ({
    page,
  }) => {
    await open(page);
    await page.getByRole("button", { name: "Add person" }).click();
    await page.getByLabel("Given name(s)").first().fill("Temporary");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect
      .poll(() =>
        page.evaluate(async () =>
          (await indexedDB.databases()).some((d) => d.name === "family-tree-demo"),
        ),
      )
      .toBe(true);

    await page.getByRole("button", { name: "Clear all my data" }).click();
    const dlg = page.getByRole("dialog", { name: "Clear all my data?" });
    await expect(dlg).toBeVisible();
    await dlg.getByRole("button", { name: "Delete everything" }).click();
    await expect(page.getByTestId("notice")).toContainText("All your data was deleted");
    await expect(summary(page)).toContainText("0 people");
    await expect
      .poll(() =>
        page.evaluate(async () =>
          (await indexedDB.databases()).some((d) => d.name === "family-tree-demo"),
        ),
      )
      .toBe(false);

    await page.reload();
    await expect(page.getByTestId("sample-badge")).toBeVisible();
  });

  test("search centers the tree on the match", async ({ page }) => {
    await open(page);
    await page.getByRole("combobox", { name: "Search the tree" }).fill("gooseberries");
    await page.getByRole("option", { name: "Marna Thistledown" }).click();
    await expect(summary(page)).toContainText("Centered on Marna Thistledown");
  });

  test("relationship finder names cousins and removals", async ({ page }) => {
    await open(page);
    await page.getByRole("tab", { name: "Relationship" }).click();
    const opt = (name: string) =>
      page.locator(`select >> option:has-text("${name}")`).first().getAttribute("value");
    await page.getByLabel("Person A").selectOption((await opt("Nell Larkspur"))!);
    await page.getByLabel("Person B").selectOption((await opt("Maris Aldervane"))!);
    await expect(page.getByTestId("relationship-result")).toHaveText(
      "Maris Aldervane is Nell Larkspur's first cousin once removed.",
    );
    await page.getByLabel("Person B").selectOption((await opt("Juniper Quillfeather"))!);
    await expect(page.getByTestId("relationship-result")).toContainText("half-sibling of a parent");
  });

  test("ancestor and descendant views and collapsing a branch", async ({ page }) => {
    await open(page);
    const whole = await peopleShown(page);
    await page.getByRole("button", { name: "Ancestors" }).click();
    const anc = await peopleShown(page);
    expect(anc).toBeLessThan(whole);
    await page.getByRole("button", { name: "Descendants" }).click();
    await page.getByRole("combobox", { name: "Search the tree" }).fill("Hollis");
    await page.getByRole("option", { name: "Hollis Quillfeather" }).click();
    const desc = await peopleShown(page);
    await page.getByRole("button", { name: "Collapse descendants of Edric Quillfeather" }).click();
    expect(await peopleShown(page)).toBeLessThan(desc);
    await page.getByRole("button", { name: "Expand descendants of Edric Quillfeather" }).click();
    expect(await peopleShown(page)).toBe(desc);
  });

  test("expand all, collapse all and generation stepper change how much of the tree shows", async ({
    page,
  }) => {
    await open(page);
    await page.getByRole("button", { name: "Descendants", exact: true }).click();
    await page.getByRole("combobox", { name: "Search the tree" }).fill("Hollis");
    await page.getByRole("option", { name: "Hollis Quillfeather" }).click();
    const all = await peopleShown(page);
    expect(all).toBeGreaterThan(2);
    const controls = page.getByTestId("branch-controls");
    await controls.getByRole("button", { name: "Collapse all" }).click();
    await expect.poll(() => peopleShown(page)).toBeLessThanOrEqual(2); // the person and their partner
    await controls.getByRole("button", { name: "Expand all" }).click();
    await expect.poll(() => peopleShown(page)).toBe(all);
    await expect(page.getByTestId("generation-count")).toContainText("below");
    await controls.getByRole("button", { name: "Show one generation fewer" }).click();
    await expect.poll(() => peopleShown(page)).toBeLessThan(all);
    await controls.getByRole("button", { name: "Show one generation more" }).click();
    await expect.poll(() => peopleShown(page)).toBe(all);
    await expect(controls.getByRole("button", { name: "Show one generation more" })).toBeDisabled();
  });

  test("timeline: life spans and events, selecting centers the tree, filters work, axe passes", async ({
    page,
  }) => {
    await open(page);
    await page.getByRole("button", { name: "Timeline" }).click();
    const tl = page.getByTestId("timeline");
    await expect(tl.getByTestId("timeline-chart")).toBeVisible();
    const bars = tl.locator("[data-person]");
    expect(await bars.count()).toBeGreaterThan(3);
    await bars.nth(2).focus();
    await page.keyboard.press("Enter");
    await expect(summary(page)).toContainText("Centered on");
    await tl
      .getByRole("button", { name: /^\d{4}\s*Born:/ })
      .first()
      .click();
    // narrowing to the direct line shows fewer people
    const before = await bars.count();
    await tl.getByLabel("Who").selectOption("line");
    expect(await bars.count()).toBeLessThanOrEqual(before);
    await tl.getByLabel("Births").uncheck();
    await tl.getByLabel("Deaths").uncheck();
    await expect(tl.getByTestId("timeline-events").getByText(/Born:/)).toHaveCount(0);
    await tl.getByLabel("Who").selectOption("all");
    await tl.getByLabel("Births").check();
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      const r = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(
        r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
      ).toEqual([]);
    }
  });

  test("relationship builder previews, links two existing people, and refuses a loop", async ({
    page,
  }) => {
    await open(page);
    await page.getByRole("tab", { name: "Builder" }).click();
    const opt = (name: string) =>
      page.locator(`select >> option:has-text("${name}")`).first().getAttribute("value");
    const preview = page.getByTestId("builder-preview");
    await page.getByLabel("Person A").selectOption((await opt("Edric Quillfeather"))!);
    await page.getByLabel("is the").selectOption("parent");
    await page.getByLabel("of Person B").selectOption((await opt("Hollis Quillfeather"))!);
    await expect(preview).toContainText(
      "Edric Quillfeather will be recorded as the father of Hollis Quillfeather",
    );
    await expect(preview).toContainText("loop");
    await expect(page.getByRole("button", { name: "Add relationship" })).toBeDisabled();

    await page.getByLabel("Person A").selectOption((await opt("Nell Larkspur"))!);
    await page.getByLabel("is the").selectOption("partner");
    await page.getByLabel("of Person B").selectOption((await opt("Maris Aldervane"))!);
    await expect(preview).not.toContainText("loop");
    await page.getByRole("button", { name: "Add relationship" }).click();
    await expect(preview).toContainText("is now recorded");
    const r = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });

  test("sourced sample: sources, tiers on the timeline, clean audit, and the living note", async ({
    page,
  }) => {
    await open(page);
    await page.getByTestId("sourced-sample").click();
    await expect(page.getByTestId("sample-badge")).toBeVisible();
    await expect(summary(page)).toContainText("of 17 people");
    await page.getByRole("tab", { name: "Sources" }).click();
    const panel = page.getByTestId("sources-panel");
    await expect(panel.getByRole("form")).toHaveCount(5);
    await expect(panel).toContainText("Cited by");
    await page.getByRole("tab", { name: /^Checks/ }).click();
    await expect(page.getByTestId("audit-list")).toHaveCount(0);
    await expect(page.getByTestId("living-note")).toContainText("8 people are marked living");
    await page.getByRole("button", { name: "Timeline" }).click();
    await expect(
      page.getByTestId("timeline-events").locator("[data-tier=confirmed]").first(),
    ).toBeVisible();
    // living people have no dates anywhere, so they are not on the timeline chart
    expect(await page.getByTestId("timeline").locator("[data-person]").count()).toBeLessThan(17);
  });

  test("a confirmed fact on a secondary source is flagged, export warns first, and can still proceed", async ({
    page,
  }) => {
    await open(page);
    await page.getByTestId("sourced-sample").click();
    await page.getByRole("combobox", { name: "Search the tree" }).fill("Walter");
    await page.getByRole("option", { name: /Walter Sample/ }).click();
    await page.getByRole("tab", { name: "Person" }).click();
    await expect(page.getByLabel("Birth confidence")).toHaveValue("confirmed");
    await page
      .getByLabel("Birth source")
      .selectOption({ label: "Family account written by a relative (secondary)" });
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.getByRole("tab", { name: /^Checks/ }).click();
    await expect(page.getByTestId("audit-list")).toContainText(
      "marked confirmed but only cites a secondary source",
    );

    await page.getByRole("button", { name: "JSON", exact: true }).click();
    await expect(page.getByTestId("export-warning")).toContainText("1 problem");
    const download = page.waitForEvent("download");
    await page.getByTestId("export-anyway").click();
    expect((await download).suggestedFilename()).toBe("family-tree.json");

    await page.getByRole("button", { name: "JSON", exact: true }).click();
    await page.getByRole("button", { name: "Review in Checks" }).click();
    await expect(page.getByTestId("audit-list")).toBeVisible();
  });

  test("marking someone living withholds their details on screen and in exports, and unticking restores them", async ({
    page,
  }) => {
    await open(page);
    await page.getByTestId("sourced-sample").click();
    await page.getByRole("combobox", { name: "Search the tree" }).fill("Walter");
    await page.getByRole("option", { name: /Walter Sample/ }).click();
    await page.getByRole("tab", { name: "Person" }).click();
    await page.getByLabel("Notes", { exact: true }).fill("ZZ-LIVING-MARKER");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.getByRole("tab", { name: "People" }).click();
    await page.getByRole("searchbox", { name: "Search people" }).fill("ZZ-LIVING-MARKER");
    const walter = page.getByRole("tabpanel").getByRole("button", { name: /Walter Sample/ });
    await expect(walter).toBeVisible();

    await walter.click();
    await page.getByRole("tab", { name: "Person" }).click();
    await page.getByLabel("This person is living").check();
    await expect(page.getByTestId("living-withheld")).toBeVisible();
    await expect(page.getByLabel("Notes", { exact: true })).toBeHidden();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByTestId("living-note")).toContainText("9 people are marked living");

    // search no longer finds the withheld note
    await page.getByRole("tab", { name: "People" }).click();
    await page.getByRole("searchbox", { name: "Search people" }).fill("ZZ-LIVING-MARKER");
    await expect(page.getByText("0 people found")).toBeVisible();

    // exports leave the details out (the audit may still ask first; proceed)
    // (marking a person with a death date as living is itself a Checks item, so export asks first)
    const dlJson = page.waitForEvent("download");
    await page.getByRole("button", { name: "JSON", exact: true }).click();
    await page.getByTestId("export-anyway").click();
    const dl = await dlJson;
    const text = readFileSync((await dl.path())!, "utf8");
    expect(text).not.toContain("ZZ-LIVING-MARKER");
    expect(text).toContain("Walter");
    const dlGed = page.waitForEvent("download");
    await page.getByRole("button", { name: "GEDCOM", exact: true }).click();
    await page.getByTestId("export-anyway").click();
    const gedText = readFileSync((await (await dlGed).path())!, "utf8");
    expect(gedText).not.toContain("ZZ-LIVING-MARKER");
    expect(gedText).toContain("RESN privacy");

    // untick: the details were only hidden, not deleted
    await page
      .getByRole("button", { name: /Walter Sample/ })
      .first()
      .click()
      .catch(() => {});
    await page.getByRole("tab", { name: "Person" }).click();
    await page.getByLabel("This person is living").uncheck();
    await expect(page.getByLabel("Notes", { exact: true })).toHaveValue("ZZ-LIVING-MARKER");
  });

  test("add a source, cite it on a birth, log research, and the new UI passes axe in both themes", async ({
    page,
  }) => {
    await open(page);
    await page.getByRole("tab", { name: "Sources" }).click();
    await page.getByRole("button", { name: "Add a source" }).click();
    const form = page.getByRole("form", { name: /Source New source/ });
    await form.getByLabel("Title").fill("Parish register");
    await form.getByLabel("Kind").selectOption("primary");
    await form.getByRole("button", { name: "Save source" }).click();
    await expect(page.getByRole("form", { name: /Source Parish register/ })).toBeVisible();

    await page.getByRole("combobox", { name: "Search the tree" }).fill("Hollis");
    await page.getByRole("option", { name: "Hollis Quillfeather" }).click();
    await page.getByRole("tab", { name: "Person" }).click();
    await page.getByLabel("Birth confidence").selectOption("confirmed");
    await page.getByLabel("Birth source").selectOption({ label: "Parish register (primary)" });
    const log = page.getByTestId("research-log");
    await log.getByLabel("Entry date").fill("2026-01-12");
    await log.getByLabel("Entry", { exact: true }).fill("Found the parish entry.");
    await log.getByRole("button", { name: "Add to log" }).click();
    await expect(log.getByRole("list", { name: "Research log entries" })).toContainText(
      "Found the parish entry.",
    );
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Saved.")).toBeVisible();
    await page.getByRole("tab", { name: "Sources" }).click();
    await expect(page.getByTestId("sources-panel")).toContainText("Cited by 1 fact");

    // marriage details on a partner
    await page.getByRole("tab", { name: "Person" }).click();
    await page
      .getByRole("button", { name: /^Marriage details/ })
      .first()
      .click();
    await page.getByLabel("Marriage date").fill("1944");
    await page.getByLabel("Marriage confidence").selectOption("probable");
    await page.getByRole("button", { name: "Save marriage details" }).click();
    await expect(
      page.getByRole("button", { name: /Hide marriage details \(1944\)/ }),
    ).toBeVisible();

    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      for (const tab of ["Person", "Sources", "Checks"]) {
        await page.getByRole("tab", { name: new RegExp(`^${tab}`) }).click();
        const r = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(
          r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
        ).toEqual([]);
      }
    }
  });

  test("GEDCOM with sources and a living flag round-trips through import", async ({ page }) => {
    await open(page);
    await page.getByTestId("sourced-sample").click();
    // Export only once the sourced sample has replaced the default tree (26 people) on screen.
    await expect(summary(page)).toContainText("17 people");
    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "GEDCOM", exact: true }).click(),
    ]);
    const path = (await dl.path())!;
    await page.getByRole("button", { name: "Start empty" }).click();
    await page.getByTestId("import-input").setInputFiles(path);
    await expect(page.getByRole("dialog", { name: "Import file?" })).toContainText("17");
    await expect(page.getByTestId("import-warnings")).toHaveCount(0);
    await page.getByTestId("confirm-import").click();
    await page.getByRole("tab", { name: "Sources" }).click();
    await expect(page.getByTestId("sources-panel").getByRole("form")).toHaveCount(5);
    await expect(page.getByTestId("living-note")).toContainText("8 people are marked living");
  });

  test("keyboard: tab into the tree, arrows move between people, Enter opens details", async ({
    page,
  }) => {
    await open(page);
    await page.locator("#card-pell").focus();
    await page.keyboard.press("ArrowRight");
    const focused = await page.evaluate(() => document.activeElement?.id);
    expect(focused).toMatch(/^card-/);
    expect(focused).not.toBe("card-pell");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("form", { name: /^Details for / })).toBeVisible();
    await page.keyboard.press("f");
    await expect(summary(page)).toContainText("Centered on");
  });

  test("add a person and relatives; impossible choices are refused with the reason", async ({
    page,
  }) => {
    await open(page);
    await page.getByRole("button", { name: "Start empty" }).click();
    await expect(summary(page)).toContainText("0 people");
    await page.getByRole("button", { name: "Add person" }).click();
    await page.getByLabel("Given name(s)").first().fill("Ada");
    await page.getByLabel("Surname").first().fill("Testwell");
    await page.getByLabel("Date").first().fill("1990");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(
      page.locator(
        "#card-" + (await page.locator("[data-person-id]").first().getAttribute("data-person-id")),
      ),
    ).toBeVisible();

    // The quick button opens the form for a parent. A parent born after Ada is refused.
    await page.getByRole("button", { name: "Add a parent of Ada Testwell" }).click();
    await expect(page.getByLabel("Relationship to this person")).toBeFocused();
    await expect(page.getByLabel("Relationship to this person")).toHaveValue("parent");
    const form = page.getByRole("region", { name: "Add a relative" });
    await form.getByLabel("Given name(s)").fill("Bo");
    await form.getByLabel("Born (optional)").fill("2005");
    await expect(form.getByTestId("add-issue")).toHaveText(
      "Not possible: Bo was born after Ada Testwell.",
    );
    await expect(form.getByRole("button", { name: "Add parent" })).toBeDisabled();
    await form.getByLabel("Born (optional)").fill("about 1962");
    await expect(form.getByTestId("add-issue")).toHaveCount(0);
    await form.getByRole("button", { name: "Add parent" }).click();
    await expect(page.getByTestId("change-toast")).toContainText(
      "Added Bo as a parent of Ada Testwell.",
    );
    await expect(page.getByTestId("tree-svg")).toHaveAttribute("data-people", "2");

    // A date edited later can still make a link implausible: that is reported, not blocked.
    await page.getByRole("button", { name: "Bo", exact: true }).click();
    await page.getByLabel("Date").first().fill("2005");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.getByRole("tab", { name: /^Checks/ }).click();
    await expect(page.getByTestId("warning-list")).toContainText("is not younger than parent");

    // Undo names what it reverses, and Redo puts it back.
    await expect(page.getByTestId("undo")).toHaveAccessibleName("Undo: Updated Bo");
    await page.getByTestId("change-toast").getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("change-toast")).toContainText("Undid: Updated Bo.");
    await expect(page.getByTestId("warning-list")).toHaveCount(0);
    await page.getByTestId("change-toast").getByRole("button", { name: "Redo" }).click();
    await expect(page.getByTestId("warning-list")).toContainText("is not younger than parent");
    // Keyboard: Ctrl+Z undoes when focus is not in a text field.
    await page.getByRole("tab", { name: /^Checks/ }).focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.getByTestId("change-toast")).toContainText("Undid: Updated Bo.");
  });

  test("removing a relationship changes only that link, and siblings can be removed", async ({
    page,
  }) => {
    await open(page);
    await page.getByRole("button", { name: "Start empty" }).click();
    await page.getByRole("button", { name: "Add person" }).click();
    await page.getByLabel("Given name(s)").first().fill("Rae");
    await page.getByRole("button", { name: "Save changes" }).click();
    const form = page.getByRole("region", { name: "Add a relative" });
    for (const [kind, given] of [
      ["parent", "Mum"],
      ["parent", "Dad"],
      ["sibling", "Sid"],
    ] as const) {
      await page.getByRole("button", { name: `Add a ${kind} of Rae` }).click();
      await form.getByLabel("Given name(s)").fill(given);
      await form.getByRole("button", { name: `Add ${kind}` }).click();
      await expect(page.getByTestId("change-toast")).toContainText(`Added ${given} as a ${kind}`);
    }
    // Sid was added through Rae's parents, so Sid shares them and cannot be removed on their own.
    const rows = page.getByTestId("relative");
    await expect(rows.filter({ hasText: "Sid" })).toContainText("Shares a recorded parent");

    // Removing Dad as Rae's parent keeps Dad as Sid's parent and Mum as Rae's.
    await page.getByRole("button", { name: "Remove Dad as a parent of Rae" }).click();
    await expect(rows.filter({ hasText: "Mum" })).toBeVisible();
    await expect(rows.filter({ hasText: "Dad" })).toHaveCount(0);
    await expect(rows.filter({ hasText: "Sid" })).toContainText("Half");
    await rows.getByRole("button", { name: "Sid", exact: true }).click();
    await expect(rows.filter({ hasText: "Dad" })).toBeVisible();
    await page.getByTestId("undo").click();

    // A sibling with no recorded parents can be removed.
    await page.getByRole("button", { name: "Start empty" }).click();
    await page.getByTestId("confirm-replace").click();
    await page.getByRole("button", { name: "Add person" }).click();
    await page.getByLabel("Given name(s)").first().fill("Ivy");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.getByRole("button", { name: "Add a sibling of Ivy" }).click();
    await form.getByLabel("Given name(s)").fill("Oak");
    await form.getByRole("button", { name: "Add sibling" }).click();
    await expect(rows.filter({ hasText: "Oak" })).toBeVisible();
    await page.getByRole("button", { name: "Remove Oak as a sibling of Ivy" }).click();
    await expect(page.getByText("No siblings recorded.")).toBeVisible();
    await page.getByTestId("change-toast").getByRole("button", { name: "Undo" }).click();
    await expect(rows.filter({ hasText: "Oak" })).toBeVisible();
  });

  test("the editor refuses a loop; a loop from an imported file is reported and the page keeps working", async ({
    page,
  }) => {
    await open(page);
    await page.getByRole("button", { name: "Start empty" }).click();
    await page.getByRole("button", { name: "Add person" }).click();
    await page.getByLabel("Given name(s)").first().fill("Loop A");
    await page.getByRole("button", { name: "Save changes" }).click();
    const form = page.getByRole("region", { name: "Add a relative" });
    await form.getByLabel("Given name(s)").fill("Loop B");
    await form.getByRole("button", { name: "Add child" }).click(); // child of A
    await expect(page.getByTestId("change-toast")).toContainText("Added Loop B as a child");
    await page.getByTestId("relative").getByRole("button", { name: "Loop B", exact: true }).click();
    await page.getByLabel("Relationship to this person").selectOption("child");
    await form.getByLabel("Someone already in the tree").check();
    const option = form
      .getByLabel("Person", { exact: true })
      .locator("option", { hasText: "Loop A" });
    await expect(option).toBeDisabled();
    await expect(option).toHaveText("Loop A: is an ancestor of Loop B, so this would make a loop");

    // A file can still hold a loop: it is reported and the page keeps working.
    const tree = {
      version: 1,
      sample: false,
      sources: {},
      people: Object.fromEntries(
        ["p_a", "p_b"].map((id, i) => [
          id,
          {
            id,
            given: `Loop ${"AB"[i]}`,
            surname: "",
            sex: "U",
            birth: { date: "", place: "" },
            death: { date: "", place: "" },
            notes: "",
          },
        ]),
      ),
      families: {
        f_1: {
          id: "f_1",
          partners: ["p_a"],
          kind: "unknown",
          ended: false,
          marriage: { date: "", place: "" },
          children: [{ personId: "p_b", pedigree: "birth" }],
        },
        f_2: {
          id: "f_2",
          partners: ["p_b"],
          kind: "unknown",
          ended: false,
          marriage: { date: "", place: "" },
          children: [{ personId: "p_a", pedigree: "birth" }],
        },
      },
    };
    await page.getByTestId("import-input").setInputFiles({
      name: "loop.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(tree)),
    });
    await page.getByRole("dialog", { name: "Import file?" }).getByTestId("confirm-import").click();
    await page.getByRole("tab", { name: /^Checks/ }).click();
    await expect(page.getByTestId("warning-list")).toContainText("would be their own ancestor");
    await expect(page.getByTestId("tree-svg")).toHaveAttribute("data-people", "2");
  });

  test("exports JSON, GEDCOM and PNG, and imports a GEDCOM with a warning for unsupported tags", async ({
    page,
  }) => {
    await open(page);
    let [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "JSON", exact: true }).click(),
    ]);
    expect(dl.suggestedFilename()).toBe("family-tree.json");
    const json = JSON.parse(readFileSync((await dl.path())!, "utf8"));
    expect(json.sample).toBe(false);
    expect(Object.keys(json.people).length).toBeGreaterThanOrEqual(25);

    [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "GEDCOM", exact: true }).click(),
    ]);
    expect(dl.suggestedFilename()).toBe("family-tree.ged");
    const ged = readFileSync((await dl.path())!, "utf8");
    expect(ged).toMatch(/^0 HEAD/);
    expect(ged).toContain("2 VERS 5.5.1");

    [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "PNG", exact: true }).click(),
    ]);
    expect(dl.suggestedFilename()).toBe("family-tree.png");
    const png = readFileSync((await dl.path())!);
    expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(png.length).toBeGreaterThan(5000);

    const custom = ged
      .replace("0 TRLR", "0 @N1@ NOTE shared\n0 TRLR")
      .replace(/(0 @I[^@]+@ INDI\n)/, "$11 OCCU Clockmaker\n");
    await page
      .getByTestId("import-input")
      .setInputFiles({ name: "family.ged", mimeType: "text/plain", buffer: Buffer.from(custom) });
    const dlg = page.getByRole("dialog", { name: "Import file?" });
    await expect(dlg).toBeVisible();
    await expect(dlg.getByTestId("import-warnings")).toContainText("INDI.OCCU");
    await expect(dlg.getByTestId("import-warnings")).toContainText("NOTE");
    await dlg.getByTestId("confirm-import").click();
    await expect(page.getByTestId("sample-badge")).toHaveCount(0);
    await expect(summary(page)).toContainText("of 26 people");
    // Importing is undoable.
    await expect(page.getByTestId("change-toast")).toContainText("Imported 26 people");
    await page.getByTestId("undo").click();
    await expect(page.getByTestId("sample-badge")).toBeVisible();
  });

  test("rejects a file that is not GEDCOM or JSON without changing the tree", async ({ page }) => {
    await open(page);
    await page
      .getByTestId("import-input")
      .setInputFiles({ name: "x.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
    await expect(page.getByTestId("notice")).toContainText("does not look like a GEDCOM file");
    await expect(page.getByTestId("sample-badge")).toBeVisible();
  });

  test("works on a phone-sized screen without horizontal page scroll", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true });
    const page = await ctx.newPage();
    await open(page);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    await ctx.close();
  });
});
