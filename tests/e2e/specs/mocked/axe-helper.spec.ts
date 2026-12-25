import { test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";

// CI failed a fine screen (board #746): axe had read the milestone's small text at 83% of its fade-in, 4.42 to 1.
test("axe reads a screen at rest, not in the middle of its fade-in", async ({ page }, testInfo) => {
  await page.setContent(`<!doctype html><html lang="en"><title>Fade</title>
    <style>
      body { background: #fff; color: #333; }
      .in { animation: in 1.5s linear; }
      .live { animation: live 1s linear infinite; }
      @keyframes in { from { opacity: 0; } }
      @keyframes live { to { transform: rotate(1turn); } }
    </style>
    <main><h1>Fade</h1><p class="in">Text that fades in</p><p class="live">Never at rest</p></main></html>`);
  await expectNoSeriousA11yViolations(page, testInfo, "a page that fades in");
});
