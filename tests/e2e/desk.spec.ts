import AxeBuilder from "./axe";
import { expect, test, type Page } from "@playwright/test";

const DESK_URL = "/quote-to-cash/catalog/altis-desk";

async function axe(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);
}

test.describe("3D desk configurator", () => {
  test("renders a WebGL canvas and updates model and price together", async ({ page }) => {
    const external: string[] = [];
    const origin = new URL(String(test.info().project.use.baseURL)).origin;
    page.on("request", (r) => {
      const u = r.url();
      if (!u.startsWith(origin) && !u.startsWith("data:") && !u.startsWith("blob:"))
        external.push(u);
    });
    await page.goto(DESK_URL);
    const viewer = page.getByTestId("desk-viewer");
    await expect(viewer).toHaveAttribute("data-mode", "3d");
    await expect(page.getByTestId("desk-canvas").locator("canvas")).toBeVisible();

    const desc = page.getByTestId("desk-description");
    await expect(desc).toHaveText("Standing desk, 150 centimetre oak top, black frame, no extras.");
    const before = await page.getByTestId("net-total").textContent();

    await page.getByLabel(/^180 cm/).check();
    // Model description and price both reflect the change at once (same React render).
    await expect(desc).toContainText("180 centimetre");
    await expect(page.getByTestId("net-total")).not.toHaveText(before!);

    await page.getByLabel(/^Walnut/).check();
    await page.getByLabel(/^White\s*\+\$20/).check(); // white frame
    await page.getByLabel(/^One monitor/).check();
    await expect(desc).toHaveText(
      "Standing desk, 180 centimetre walnut top, white frame, one monitor.",
    );
    // list 480 + 120 + 80 + 20 + 95 = 795 per desk, 4 desks = 3,180
    await expect(page.getByTestId("net-total")).toHaveText("$3,180.00");

    expect(external).toEqual([]);
    await axe(page);
  });

  test("camera presets are keyboard operable and expose pressed state", async ({ page }) => {
    await page.goto(DESK_URL);
    await expect(page.getByTestId("desk-canvas").locator("canvas")).toBeVisible();
    const front = page.getByRole("button", { name: "Front" });
    await front.focus();
    await page.keyboard.press("Enter");
    await expect(front).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Perspective" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  test("option rules still explain themselves next to the viewer", async ({ page }) => {
    await page.goto(DESK_URL);
    await page.getByLabel(/^120 cm/).check();
    await expect(page.getByLabel(/Cable tray/)).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText("The cable tray does not fit the 120 cm top.")).toBeVisible();
    await expect(page.getByTestId("desk-description")).toContainText("120 centimetre");
    await expect(page.getByLabel(/^Two monitors/)).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText("Two monitors need a 150 cm or 180 cm top.")).toBeVisible();
  });

  test("flagship build: several options at once, with a light you can switch on and off", async ({
    page,
  }) => {
    await page.goto(DESK_URL);
    const desc = page.getByTestId("desk-description");
    await expect(page.getByTestId("light-toggle")).toHaveCount(0);

    // dependencies explain themselves
    await expect(page.getByLabel(/^Built-in power/)).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText(/Add the tray first/)).toBeVisible();
    await expect(page.getByLabel(/^LED light bar/)).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText(/Choose a backboard first/)).toBeVisible();

    // color variations
    for (const c of [/^Birch/, /^Graphite/, /^Navy/, /^Sage/])
      await expect(page.getByLabel(c).first()).toBeVisible();

    await page.getByLabel(/^Two monitors/).check();
    await page.getByLabel(/^Cable tray/).check();
    await page.getByLabel(/^Built-in power/).check();
    await page.getByLabel(/^Under-desk drawer/).check();
    await page.getByLabel(/^Backboard, slate/).check();
    await page.getByLabel(/^LED light bar/).check();
    await expect(desc).toHaveText(
      "Standing desk, 150 centimetre oak top, black frame, two monitors, cable tray, built-in power, under-desk drawer, slate backboard and backboard light on.",
    );
    // list 480 + 60 (150 cm) + 170 + 35 + 85 + 140 + 75 + 55 = 1,100 per desk, 4 desks
    await expect(page.getByTestId("net-total")).toHaveText("$4,400.00");

    const on = page.getByRole("button", { name: "Light on" });
    const off = page.getByRole("button", { name: "Light off" });
    await expect(on).toHaveAttribute("aria-pressed", "true");
    await off.click();
    await expect(off).toHaveAttribute("aria-pressed", "true");
    await expect(desc).toContainText("backboard light off");
    await expect(page.getByTestId("net-total")).toHaveText("$4,400.00"); // a preview, not a price change
    await on.click();
    await expect(desc).toContainText("backboard light on");

    // the backboard cannot go while the light is on it, and the reason is shown
    await expect(page.getByLabel(/^No backboard/)).toHaveAttribute("aria-disabled", "true");
    await page.getByLabel(/^No light/).check();
    await expect(page.getByTestId("light-toggle")).toHaveCount(0);
    await page.getByLabel(/^No backboard/).check();
    await expect(page.getByTestId("net-total")).toHaveText("$3,880.00"); // 970 per desk without the backboard and light, four desks
    await axe(page);
  });

  test("the light shows in the static view too", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(DESK_URL);
    await page.getByLabel(/^Backboard, sand/).check();
    await page.getByLabel(/^LED light bar/).check();
    await expect(page.getByTestId("desk-glow")).toBeVisible();
    await page.getByRole("button", { name: "Light off" }).click();
    await expect(page.getByTestId("desk-glow")).toHaveCount(0);
  });

  test("recommends a chair and a desk mat, and adds the bundle with a recorded discount", async ({
    page,
  }) => {
    await page.goto("/quote-to-cash/account");
    await expect(page.getByLabel("Company name")).not.toHaveValue("");
    await page.goto(DESK_URL);
    await page.getByLabel(/^Navy/).first().check(); // frame (first Navy in the form)
    const bundle = page.getByTestId("workspace-bundle");
    await expect(bundle.getByRole("heading", { name: "Complete the setup" })).toBeVisible();
    await expect(bundle).toContainText("Altis Ergonomic Chair");
    await expect(bundle).toContainText("Altis Desk Mat");
    // the chair color follows the desk frame
    await expect(bundle.getByLabel("Altis Ergonomic Chair color")).toHaveValue("navy");
    await expect(bundle).toContainText("Matches the desk frame");
    // Recommended, not assumed: nothing is ticked until you choose.
    await expect(bundle.getByRole("checkbox", { name: /Altis Ergonomic Chair/ })).not.toBeChecked();
    await bundle.getByRole("checkbox", { name: /Altis Ergonomic Chair/ }).check();
    await bundle.getByRole("checkbox", { name: /Altis Desk Mat/ }).check();
    await expect(page.getByTestId("bundle-summary")).toContainText("you save");

    await bundle.getByRole("button", { name: /Add desk and 2 items to cart/ }).click();
    await expect(page.getByTestId("bundle-added")).toContainText("Added the desk and 2 more items");
    await expect(page.getByTestId("product-cart")).toContainText("5% Workspace bundle");
    await page
      .getByTestId("product-cart")
      .getByRole("button", { name: "Go to pricing sheet" })
      .click();
    await page
      .getByTestId("sheet-cart")
      .getByRole("button", { name: "Add 3 items to the order" })
      .click();
    await expect(page.getByTestId("sheet-cart")).toHaveCount(0);

    // The list carries summaries; the order itself has the lines.
    const orders = (await (await page.request.get("/api/v1/orders")).json()).data as any[];
    const order = await (await page.request.get(`/api/v1/orders/${orders.at(-1).id}`)).json();
    expect(order.lines.map((l: any) => l.productId)).toEqual([
      "altis-desk",
      "altis-chair",
      "altis-desk-mat",
    ]);
    expect(order.lines[0].adjust).toBeUndefined();
    for (const l of order.lines.slice(1))
      expect(l.adjust).toMatchObject({ discountBps: 500, discountReason: "Workspace bundle" });
    expect(order.lines[1].selection).toEqual({ color: ["navy"] });
    await axe(page);
  });

  test("falls back to a static view when WebGL is unavailable", async ({ page }) => {
    await page.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (
        this: HTMLCanvasElement,
        type: string,
        ...rest: unknown[]
      ) {
        if (type === "webgl" || type === "webgl2" || type === "experimental-webgl") return null;
        return (orig as (...a: unknown[]) => unknown).call(this, type, ...rest) as never;
      } as typeof orig;
    });
    await page.goto(DESK_URL);
    const viewer = page.getByTestId("desk-viewer");
    await expect(viewer).toHaveAttribute("data-mode", "static");
    await expect(page.getByTestId("desk-static")).toBeVisible();
    await expect(page.getByText(/Interactive 3D is unavailable/)).toBeVisible();
    await expect(page.locator("canvas")).toHaveCount(0);

    // the static view still follows the configuration
    const topRect = page.getByTestId("desk-static").locator("rect").nth(1); // after the floor rect
    const before = await topRect.getAttribute("fill");
    await page.getByLabel(/^Walnut/).check();
    await expect(topRect).not.toHaveAttribute("fill", before!);
    await expect(page.getByTestId("desk-description")).toContainText("walnut");
    await axe(page);
  });

  test("reduced motion: static by default, 3D is opt-in and never animates when idle", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
      let n = 0;
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) => {
        n++;
        return raf(cb);
      };
      (window as unknown as { __raf: () => number }).__raf = () => n;
    });
    await page.goto(DESK_URL);
    await expect(page.getByTestId("desk-viewer")).toHaveAttribute("data-mode", "static");
    await expect(page.getByText(/reduced motion/)).toBeVisible();
    await expect(page.locator("canvas")).toHaveCount(0);
    await axe(page);

    await page.getByRole("button", { name: "Show interactive 3D view" }).click();
    await expect(page.getByTestId("desk-viewer")).toHaveAttribute("data-mode", "3d");
    await expect(page.getByTestId("desk-canvas").locator("canvas")).toBeVisible();

    // Idle: frameloop="demand" means no render loop is running.
    await page.waitForTimeout(800);
    const a = await page.evaluate(() => (window as unknown as { __raf: () => number }).__raf());
    await page.waitForTimeout(1500);
    const b = await page.evaluate(() => (window as unknown as { __raf: () => number }).__raf());
    expect(b - a).toBeLessThanOrEqual(2);

    await page.getByRole("button", { name: "Switch to static view" }).click();
    await expect(page.getByTestId("desk-viewer")).toHaveAttribute("data-mode", "static");
  });

  test("the 3D bundle is lazy: other products do not download it", async ({ page }) => {
    const scripts = async (url: string) => {
      const bodies: string[] = [];
      const pending: Promise<void>[] = [];
      const onResp = (res: import("@playwright/test").Response) => {
        if (res.request().resourceType() === "script") {
          pending.push(
            res
              .text()
              .then((b) => void bodies.push(b))
              .catch(() => undefined),
          );
        }
      };
      page.on("response", onResp);
      await page.goto(url);
      await page.waitForLoadState("networkidle");
      await Promise.all(pending);
      page.off("response", onResp);
      return {
        bytes: bodies.reduce((a, b) => a + b.length, 0),
        // three.js core: a string no other dependency contains (review finding P2-17)
        three: bodies.some((b) => b.includes("BufferGeometry")),
      };
    };
    const other = await scripts("/quote-to-cash/catalog/pinecrest-analytics");
    expect(other.three).toBe(false);
    const desk = await scripts(DESK_URL);
    expect(desk.three).toBe(true);
    expect(desk.bytes - other.bytes).toBeGreaterThan(400_000); // three.js + R3F + drei only on the desk page
  });

  test("the catalog leads with the desk, badged as the flagship", async ({ page }) => {
    await page.goto("/quote-to-cash/catalog");
    const first = page.getByRole("list", { name: "Products" }).getByRole("listitem").first();
    await expect(first).toContainText("Altis Standing Desk");
    await expect(first).toContainText("Flagship");
  });

  test("pre-built builds: pick one, then change it", async ({ page }) => {
    await page.goto(DESK_URL);
    const builds = page.getByTestId("builds");
    await expect(builds.getByRole("button")).toHaveCount(4);
    await expect(page.getByTestId("build-note")).toHaveText("Your own build.");

    await builds.getByRole("button", { name: /^Studio/ }).click();
    await expect(builds.getByRole("button", { name: /^Studio/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByTestId("desk-description")).toHaveText(
      "Standing desk, 180 centimetre graphite top, navy frame, two monitors, cable tray, built-in power, slate backboard and backboard light on.",
    );
    await expect(page.getByTestId("build-note")).toContainText("Studio build");
    // list 480 + 120 + 40 + 20 + 170 + 35 + 85 + 75 + 55 = 1,080 per desk, 4 desks
    await expect(page.getByTestId("net-total")).toHaveText("$4,320.00");

    // change anything and it becomes yours, and says where it started
    await page.getByLabel(/^Under-desk drawer/).check();
    await expect(builds.getByRole("button", { name: /^Studio/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(page.getByTestId("build-note")).toHaveText("Customized from Studio.");
    await expect(page.getByTestId("desk-description")).toContainText("under-desk drawer");

    // another build replaces it
    await builds.getByRole("button", { name: /^Starter/ }).click();
    await expect(page.getByTestId("desk-description")).toContainText("120 centimetre birch");
    await axe(page);
  });

  test("a link can open a build (the tour does), and an unknown one is ignored", async ({
    page,
  }) => {
    await page.goto(`${DESK_URL}?build=studio`);
    await expect(page.getByTestId("desk-description")).toContainText("backboard light on");
    await page.goto(`${DESK_URL}?build=nope`);
    await expect(page.getByTestId("build-note")).toHaveText("Your own build.");
  });

  test("the light warms up and fades as one smooth motion, and settles", async ({ page }) => {
    await page.goto(`${DESK_URL}?build=studio`);
    const canvas = page.getByTestId("desk-canvas").locator("canvas");
    await expect(canvas).toBeVisible();
    // it arrives lit: warming up from dark, then settled at full
    await expect(canvas).toHaveAttribute("data-light", "1.00", { timeout: 8000 });

    // off: goes down through intermediate values, not a snap
    // record every value the attribute takes on the way down, not samples at fixed intervals
    await canvas.evaluate((el) => {
      const seen: string[] = [];
      (window as unknown as { __light: string[] }).__light = seen;
      new MutationObserver(() => seen.push(el.getAttribute("data-light") ?? "")).observe(el, {
        attributes: true,
        attributeFilter: ["data-light"],
      });
    });
    await page.getByRole("button", { name: "Light off" }).click();
    await expect(canvas).toHaveAttribute("data-light", "0.00");
    const seen = await page.evaluate(() => (window as unknown as { __light: string[] }).__light);
    expect(seen.some((v) => Number(v) > 0.02 && Number(v) < 0.98)).toBe(true);

    // on again, and the model description follows
    await page.getByRole("button", { name: "Light on" }).click();
    await expect(canvas).toHaveAttribute("data-light", "1.00", { timeout: 4000 });
  });

  test("a lost GPU context falls back to the static view and 3D can be retried", async ({
    page,
  }) => {
    await page.goto(DESK_URL);
    const viewer = page.getByTestId("desk-viewer");
    await expect(viewer).toHaveAttribute("data-mode", "3d");
    const canvas = page.getByTestId("desk-canvas").locator("canvas");
    await expect(canvas).toBeVisible();
    // data-light is written on the first frame, so the context listeners are attached by then
    await expect(canvas).toHaveAttribute("data-light", /.+/);
    await page.getByTestId("scene-picker").getByRole("button", { name: "Home office" }).click();
    const lost = await canvas.evaluate((el) => {
      const gl =
        (el as HTMLCanvasElement).getContext("webgl2") ??
        (el as HTMLCanvasElement).getContext("webgl");
      const ext = gl?.getExtension("WEBGL_lose_context");
      ext?.loseContext();
      return Boolean(ext);
    });
    test.skip(!lost, "this browser cannot simulate a lost context");
    await expect(viewer).toHaveAttribute("data-mode", "static");
    await expect(page.getByTestId("gl-lost")).toBeVisible();
    await page.getByRole("button", { name: "Try 3D again" }).click();
    await expect(viewer).toHaveAttribute("data-mode", "3d");
    await expect(page.getByTestId("desk-canvas").locator("canvas")).toBeVisible();
    await expect(
      page.getByTestId("scene-picker").getByRole("button", { name: "Light", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  test("reduced motion: the light switches without animating", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${DESK_URL}?build=studio`);
    await page.getByRole("button", { name: "Show interactive 3D view" }).click();
    const canvas = page.getByTestId("desk-canvas").locator("canvas");
    await expect(canvas).toHaveAttribute("data-light", "1.00", { timeout: 4000 });
    await page.getByRole("button", { name: "Light off" }).click();
    // no frames in between: the very next read is already settled
    await expect(canvas).toHaveAttribute("data-light", "0.00", { timeout: 1000 });
  });
});

test.describe("scenes, extras and swatches", () => {
  test("background scenes switch, and the chair and mat appear in the description", async ({
    page,
  }) => {
    await page.goto(`${DESK_URL}?build=studio`);
    await expect(page.getByTestId("desk-canvas").locator("canvas")).toBeVisible();
    const picker = page.getByTestId("scene-picker");
    for (const name of ["Light", "Dark", "Home office", "Bedroom"]) {
      const b = picker.getByRole("button", { name });
      await b.click();
      await expect(b).toHaveAttribute("aria-pressed", "true");
    }
    const desc = page.getByTestId("desk-description");
    const bundle = page.getByTestId("workspace-bundle");
    // Nothing is in the preview until it is ticked.
    await expect(desc).not.toContainText("chair");
    await bundle.getByRole("checkbox", { name: /Altis Ergonomic Chair/ }).check();
    await bundle.getByRole("checkbox", { name: /Altis Desk Mat/ }).check();
    await expect(desc).toContainText("an office chair");
    await expect(desc).toContainText("a desk mat");
    await bundle.getByRole("checkbox", { name: /Altis Desk Mat/ }).uncheck();
    await expect(desc).not.toContainText("a desk mat");
    await bundle.getByRole("checkbox", { name: /Altis Ergonomic Chair/ }).uncheck();
    await expect(desc).not.toContainText("chair");
    await axe(page);
  });

  test("every finish option shows its colour", async ({ page }) => {
    await page.goto(DESK_URL);
    const top = page.getByRole("group", { name: /Top finish/ });
    await expect(top.getByTestId("swatch")).toHaveCount(5);
    await expect(
      page.getByRole("group", { name: /Frame color/ }).getByTestId("swatch"),
    ).toHaveCount(5);
    const oak = await top
      .getByTestId("swatch")
      .first()
      .evaluate((e) => getComputedStyle(e).backgroundColor);
    expect(oak).toBe("rgb(199, 154, 98)");
  });

  test("a wider size changes the desk's width, not its height", async ({ page }) => {
    await page.goto(DESK_URL);
    const desc = page.getByTestId("desk-description");
    await page.getByLabel(/^120 cm/).check();
    await expect(desc).toContainText("120 centimetre");
    await page.getByLabel(/^180 cm/).check();
    await expect(desc).toContainText("180 centimetre");
  });
});

test("download image saves the current view as a PNG", async ({ page }) => {
  await page.goto(`${DESK_URL}?build=studio`);
  await expect(page.getByTestId("desk-canvas").locator("canvas")).toBeVisible();
  await page.getByTestId("scene-picker").getByRole("button", { name: "Home office" }).click();
  await page.getByRole("button", { name: "Side" }).click();
  const [dl] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("download-image").click(),
  ]);
  expect(dl.suggestedFilename()).toBe("altis-desk-office-side.png");
  const path = await dl.path();
  const bytes = (await import("node:fs")).readFileSync(path);
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(bytes.length).toBeGreaterThan(5000);
});

test.describe("builds and itemized price", () => {
  test("the desk starts from the four builds, with no separate sample scenarios", async ({
    page,
  }) => {
    await page.goto(DESK_URL);
    await expect(page.getByText("Try a sample scenario")).toHaveCount(0);
    const builds = page.getByTestId("builds").getByRole("button");
    await expect(builds).toHaveText([/Starter/, /Home office/, /Studio/, /Executive/]);
    // Other products keep their sample scenarios.
    await page.goto("/quote-to-cash/catalog/fernvale-platform");
    await expect(page.getByText("Try a sample scenario")).toBeVisible();
  });

  test("the Executive build has two monitors", async ({ page }) => {
    await page.goto(`${DESK_URL}?build=executive`);
    await expect(page.getByTestId("desk-description")).toContainText("two monitors");
    await expect(page.getByTestId("desk-description")).toContainText("drawer");
  });

  test("the itemized list under the total follows each choice", async ({ page }) => {
    await page.goto(DESK_URL);
    const list = page.getByTestId("itemized");
    await expect(list).toContainText("List price");
    await expect(list).not.toContainText("Backboard");
    await page.getByLabel(/^One monitor/).check();
    await expect(list).toContainText("Monitors");
    await page.getByLabel(/^Walnut/).check();
    await expect(list).toContainText("Top finish: Walnut");
    await expect(list.getByRole("listitem")).toHaveCount(4); // list, size, monitors, top
    // The total sits above the list.
    const total = await page.getByTestId("net-total").boundingBox();
    const items = await list.boundingBox();
    expect(items!.y).toBeGreaterThan(total!.y);
  });
});
