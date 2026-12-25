import { join } from "node:path";
import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./axe";
import { faintTexts } from "./contrast";
import { e2eRoot } from "./env";
import { settle, TOUCH_MIN } from "./screens";

/**
 * Waits until the page has the size it was given and nothing on it is moving or changing colour. On a slow machine a
 * button that has just been enabled still has its disabled background for a moment, and axe measures that.
 */
async function still(page: Page) {
  await page.waitForFunction(({ width, height }) => {
    const moving = document
      .getAnimations()
      .some((one) => one.playState === "running" && one.effect?.getComputedTiming().endTime !== Infinity);
    return window.innerWidth === width && window.innerHeight === height && !moving;
  }, page.viewportSize()!);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/**
 * An open dialog on a computer and on a phone: it fits the screen, its controls can be tapped, nothing touches its text,
 * its fields start on one line, every text is readable, and axe finds nothing serious. The page ends at 1280.
 * `accepted` matches the texts whose contrast is left out (`faintTexts`).
 */
export async function expectDialogReads(
  page: Page,
  testInfo: TestInfo,
  name: string,
  dialog: Locator,
  accepted?: string,
) {
  for (const width of [390, 1280]) {
    const where = `${name} at ${width}`;
    await page.setViewportSize({ width, height: 844 });
    await settle(page);
    await still(page);
    if (process.env.E2E_SCREENSHOTS) {
      await page.waitForTimeout(400);
      const file = `dialog-${name.replaceAll(" ", "-")}-${width}.png`;
      await page.screenshot({ path: join(e2eRoot, "test-results", "screens", file) });
    }
    const problemsNow = () =>
      dialog.evaluate((box, min) => {
        const problems: string[] = [];
        const edge = box.getBoundingClientRect();
        if (edge.top < 0 || edge.bottom > window.innerHeight) problems.push("runs off the screen");
        if (box.scrollWidth > box.clientWidth) problems.push("scrolls sideways");
        for (const control of box.querySelectorAll("button, input:not([type=hidden]), select, textarea")) {
          // Inside a sentence it is as high as its line (WCAG 2.5.8's exception, as in `measureFit`).
          if (control.parentElement!.matches("p") && control.parentElement!.textContent !== control.textContent)
            continue;
          const target = (control.matches("[type=checkbox], [type=radio]") && control.closest("label")) || control;
          const { width: w, height: h } = target.getBoundingClientRect();
          if (w > 0 && !control.closest(".tp-sr-only") && (w < min || h < min))
            problems.push(`${Math.round(w)}x${Math.round(h)} ${control.ariaLabel ?? control.textContent}`);
        }
        for (const line of box.querySelectorAll("p, li, label")) {
          const words = document.createRange();
          words.selectNodeContents(line);
          const { left, right } = words.getBoundingClientRect();
          const room = line.getBoundingClientRect();
          if (left < room.left - 1 || right > room.right + 1)
            problems.push(`runs past its line: ${line.textContent!.slice(0, 60)}`);
        }
        const parts = [...box.children].filter((part) => part.getBoundingClientRect().height > 0);
        const text = parts.findIndex((part) => part.matches(".tp-dialog__body"));
        const next = text < 0 ? undefined : parts[text + 1];
        if (next && next.getBoundingClientRect().top - parts[text]!.getBoundingClientRect().bottom < 12)
          problems.push("the text touches what follows it");
        // Fields one under the other start on one line, also when some share a row.
        const starts = [...box.querySelectorAll(".tp-field")].map((field) =>
          Math.round(edge.right - field.getBoundingClientRect().right),
        );
        if (new Set(starts.filter((start) => start < 48)).size > 1) problems.push(`fields start at ${starts}`);
        return problems;
      }, TOUCH_MIN);
    // Asked again for a moment: what counts is the dialog once it rests.
    await expect.configure({ soft: true }).poll(problemsNow, { message: where, timeout: 3_000 }).toEqual([]);
    await still(page);
    // The same elements at both widths: once is enough for names and roles.
    if (width === 390) await expectNoSeriousA11yViolations(page, testInfo, where);
    expect.soft(await faintTexts(page, accepted), `${where}: every text is readable`).toEqual([]);
  }
  await page.setViewportSize({ width: 1280, height: 844 });
}
