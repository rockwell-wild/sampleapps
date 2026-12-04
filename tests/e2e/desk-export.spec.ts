import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";

/** Clicks an export button and returns the saved file's bytes. */
async function save(page: Page, testId: string, filename: string) {
  const pending = page.waitForEvent("download");
  await page.getByTestId(testId).click();
  const d = await pending;
  expect(d.suggestedFilename()).toBe(filename);
  return fs.readFileSync((await d.path())!);
}

/** The node names inside a binary glTF, after checking its header. */
function glbNodes(bytes: Buffer): string[] {
  expect(bytes.subarray(0, 4).toString("ascii")).toBe("glTF");
  expect(bytes.readUInt32LE(4)).toBe(2); // glTF version 2
  expect(bytes.readUInt32LE(8)).toBe(bytes.length); // declared length matches the file
  const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString("utf8"));
  return (json.nodes as Array<{ name?: string }>).map((n) => n.name ?? "");
}

test("the desk exports as a valid .glb and .usdz, with the chair when ticked", async ({ page }) => {
  test.slow();
  await page.goto("/quote-to-cash/catalog/altis-desk?build=studio");
  await expect(page.getByTestId("desk-canvas").locator("canvas")).toBeVisible();

  const plain = glbNodes(await save(page, "download-glb", "altis-desk.glb"));
  expect(plain).toEqual(expect.arrayContaining(["top", "light-bar", "backboard"]));
  expect(plain).not.toContain("chair-seat");

  await page.getByTestId("workspace-bundle").getByRole("checkbox", { name: /Chair/ }).check();
  expect(glbNodes(await save(page, "download-glb", "altis-desk.glb"))).toContain("chair-seat");

  // A USDZ is a zip: it starts with the local file header signature.
  const usdz = await save(page, "download-usdz", "altis-desk.usdz");
  expect(usdz.subarray(0, 4).toString("hex")).toBe("504b0304");
  expect(usdz.length).toBeGreaterThan(1000);
});
