import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { faintTexts } from "../../support/contrast";
import { e2eRoot } from "../../support/env";
import { mockedSlug, origins } from "../../support/mocked-console";
import { person, serveOwner, session } from "../../support/mocked-owner";
import { settle } from "../../support/screens";

// Every console screen, for an owner of a used studio, at a phone's and a laptop's width (board #708). The member
// app's screens are in member-axe.spec.ts and the pages before sign-in in visitor-axe.spec.ts.

const screens = [
  ["members", ""],
  ["today", "/today"],
  ["reports", "/reports"],
  ["schedule", "/schedule"],
  ["class", `/schedule/sessions/${session.id}`],
  ["weekly classes", "/weekly-classes"],
  ["class types", "/class-types"],
  ["rooms", "/rooms"],
  ["passes", "/passes"],
  ["pass import", "/passes/import"],
  ["people", "/people"],
  ["person", `/people/${person.id}`],
  ["import", "/people/import"],
  ["duplicates", "/duplicates"],
  ["invitations", "/invitations"],
  ["roles", "/roles"],
  ["audit", "/audit"],
  ["publish", "/publish"],
  ["settings", "/settings"],
  ["message template", "/settings/templates/reminder.class_soon"],
  ["help", "/help"],
  ["account security", "/account/security"],
] as const;

for (const [name, path] of screens)
  test(`console ${name}: axe finds nothing serious, every text is readable (1280, 390)`, async ({
    browser,
  }, testInfo) => {
    const context = await browser.newContext({ locale: "he-IL", timezoneId: "Asia/Jerusalem" });
    const unknown = await serveOwner(context);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${origins["admin-web"]}${path === "/account/security" ? "" : `/o/${mockedSlug}`}${path}`);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      await settle(page);
      await expect(page.getByText("משהו השתבש")).toHaveCount(0);
      await expect(page.getByText(/^אין לך (גישה|הרשאה)/), "the screen itself, not the no-access page").toHaveCount(0);
      if (name === "today") await expect(page.getByText("מתחיל בעוד 60 דק׳")).toBeVisible();
      await expect(page.getByRole("main")).toHaveCount(1);
      await expectNoSeriousA11yViolations(page, testInfo, `admin-web ${name} ${width}`);
      if (process.env.E2E_SCREENSHOTS) {
        await page.waitForTimeout(500);
        const file = `console-${name.replaceAll(" ", "-")}-${width}.png`;
        await page.screenshot({ path: join(e2eRoot, "test-results", "screens", file), fullPage: true });
      }
      expect
        .soft(await page.evaluate(() => document.documentElement.scrollWidth), `no sideways scroll at ${width}`)
        .toBeLessThanOrEqual(width);
      const cut = await page
        .locator(".tp-table-wrap")
        .evaluateAll((wraps) => wraps.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.ariaLabel));
      expect.soft(cut, `no table hides columns behind a sideways scroll at ${width}`).toEqual([]);
      // On a phone a row's button stands beside the row's first line: a long email must wrap before it.
      const covered = await page.locator(".tp-table--stack tr:has(> .tp-table__end)").evaluateAll((rows) =>
        rows.flatMap((row) => {
          const text = document.createRange();
          text.selectNodeContents(row.firstElementChild!);
          const controls = [...row.querySelectorAll(".tp-table__end :is(button, a)")].map((el) =>
            el.getBoundingClientRect(),
          );
          const hit = [...text.getClientRects()].some((line) =>
            controls.some(
              (button) =>
                line.left < button.right &&
                button.left < line.right &&
                line.top < button.bottom &&
                button.top < line.bottom,
            ),
          );
          return hit ? [row.firstElementChild!.textContent] : [];
        }),
      );
      expect.soft(covered, `no row's button covers its first line at ${width}`).toEqual([]);
      expect.soft(await faintTexts(page), `every text is readable at ${width}`).toEqual([]);
    }
    expect(errors, "no script error on the screen").toEqual([]);
    expect([...unknown], "every read the screen makes has a made-up answer").toEqual([]);
    await context.close();
  });
