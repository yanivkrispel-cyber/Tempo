import { expect, test, type Page } from "@playwright/test";

// #681: on a phone a dialog is a bottom sheet, and the toast region sits 104px above the bottom (over the tab bar).
// A tall sheet (the room map, found by the rehearsal on board #667) then had "החדר נוסף" over its fields and its
// buttons. While a sheet is open the toasts move to the top of the screen, over the sheet's handle and title only.
const previewUrl = new URL("../../../../packages/design-system/docs/preview.html", import.meta.url).href;

async function addToastRegion(page: Page) {
  await page.evaluate(() => {
    const region = document.createElement("section");
    region.className = "tp-toast-region";
    region.setAttribute("aria-label", "הודעות");
    region.innerHTML =
      '<div class="tp-toast tp-toast--success"><span class="tp-toast__tile"></span><span>החדר נוסף</span>' +
      '<button type="button" class="tp-toast__close" aria-label="סגירה">×</button></div>';
    document.body.append(region);
  });
}

async function openTallSheet(page: Page) {
  await page.evaluate(() => {
    const scrim = document.createElement("div");
    scrim.className = "tp-scrim";
    const lines = Array.from({ length: 40 }, (_, index) => `<p>שורה ${index + 1}</p>`).join("");
    scrim.innerHTML =
      '<div class="tp-dialog" role="dialog" aria-label="מפת החדר"><h2 class="tp-dialog__title">מפת החדר</h2>' +
      `<div class="tp-dialog__body">${lines}</div></div>`;
    document.body.append(scrim);
  });
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("with no sheet open, the toast stays near the bottom, above the tab bar", async ({ page }) => {
    await page.goto(previewUrl);
    await addToastRegion(page);
    const toast = (await page.locator(".tp-toast-region > .tp-toast").boundingBox())!;
    expect(toast.y + toast.height).toBeGreaterThan(844 / 2);
    expect(toast.y + toast.height).toBeLessThanOrEqual(844 - 104 + 1);
  });

  test("with a tall sheet open, the toast moves to the top and covers only the sheet's title band", async ({
    page,
  }) => {
    await page.goto(previewUrl);
    await openTallSheet(page);
    await addToastRegion(page);
    const toast = (await page.locator(".tp-toast-region > .tp-toast").boundingBox())!;
    expect(toast.y).toBeGreaterThanOrEqual(0);
    expect(toast.y + toast.height).toBeLessThanOrEqual(100);
    await expect(page.locator(".tp-toast-region > .tp-toast")).toBeInViewport();
  });
});

test.describe("on a computer", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });

  test("the toast keeps its bottom end corner while a centred dialog is open", async ({ page }) => {
    await page.goto(previewUrl);
    await openTallSheet(page);
    await addToastRegion(page);
    const toast = (await page.locator(".tp-toast-region > .tp-toast").boundingBox())!;
    expect(toast.y + toast.height).toBeGreaterThan(800 - 100);
  });
});
