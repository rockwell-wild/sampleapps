import Base from "@axe-core/playwright";
import type { Page } from "@playwright/test";

/**
 * AxeBuilder for the e2e suite. WCAG 2.2's target-size rule treats a link or button as too small
 * when another element covers part of it. A test that has scrolled can leave a target under the
 * sticky top bar, so the same page passed or failed depending on where the last click scrolled.
 * Each run scrolls to the top first, where nothing sits under the bar, and scrolls back after.
 * Specs import this instead of `@axe-core/playwright` (a unit test checks).
 */
export default class AxeBuilder extends Base {
  private readonly target: Page;

  constructor(params: ConstructorParameters<typeof Base>[0]) {
    super(params);
    this.target = params.page;
  }

  override async analyze() {
    const at = await this.target.evaluate(() => {
      const pos = [window.scrollX, window.scrollY] as const;
      window.scrollTo(0, 0);
      return pos;
    });
    try {
      return await super.analyze();
    } finally {
      await this.target.evaluate(([x, y]) => window.scrollTo(x, y), at);
    }
  }
}
