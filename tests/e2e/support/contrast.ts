import type { Page } from "@playwright/test";

/** A text whose contrast with the pixels behind it is under WCAG AA (4.5, or 3 for large text). */
export interface FaintText {
  text: string;
  contrast: number;
  needs: number;
  /** The element's class and its parent's, to find it. */
  at: string;
}

interface Text {
  text: string;
  at: string;
  needs: number;
  color: number[];
  alpha: number;
  box: { x: number; y: number; width: number; height: number };
}

/**
 * axe leaves out text on a gradient, a photo or glass ("incomplete"), which is where the member app puts its largest
 * cards. This measures it: every visible text's colour, then a screenshot with the text made transparent, and the
 * contrast with the pixels really behind it (the faintest tenth of them). Left out: text for screen readers only,
 * disabled controls, chart labels (SVG text is painted with fill, not color), and what `accepted` matches. The page is
 * left as it was, so it can be measured again.
 */
export async function faintTexts(page: Page, accepted?: string): Promise<FaintText[]> {
  const viewport = page.viewportSize()!;
  const { width } = viewport;
  // The whole page in one viewport, so nothing sits under the tab bar.
  // A tall dialog scrolls inside itself, so the viewport has to be as high as all of it too.
  const height = await page.evaluate(() =>
    Math.max(
      document.documentElement.scrollHeight,
      ...[...document.querySelectorAll("[role=dialog]")].map((d) => d.scrollHeight),
    ),
  );
  await page.setViewportSize({ width, height: Math.min(height + 120, 8_000) });
  // The entrance animations end before anything is measured.
  await page.waitForTimeout(600);

  const texts = await page.evaluate((skip): Text[] => {
    const brush = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const rgba = (color: string) => {
      brush.clearRect(0, 0, 1, 1);
      brush.fillStyle = color;
      brush.fillRect(0, 0, 1, 1);
      return Array.from(brush.getImageData(0, 0, 1, 1).data);
    };
    const found: Text[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const element = node.parentElement!;
      const text = node.textContent!.trim();
      if (!text || element.closest(`svg, .tp-sr-only, :disabled, [aria-disabled="true"]${skip ? `, ${skip}` : ""}`))
        continue;
      const style = getComputedStyle(element);
      if (style.visibility === "hidden") continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const line = [...range.getClientRects()].find((rect) => rect.width >= 3 && rect.height >= 6);
      if (!line) continue;
      // Only the part on screen: a line cut with "…" goes on, unseen, under whatever stands beside it.
      let [left, right] = [line.left, line.right];
      for (let at: Element | null = element; at; at = at.parentElement) {
        if (getComputedStyle(at).overflowX === "visible") continue;
        const edge = at.getBoundingClientRect();
        [left, right] = [Math.max(left, edge.left), Math.min(right, edge.right)];
      }
      if (right - left < 3) continue;
      const box = new DOMRect(left, line.y, right - left, line.height);
      const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      if (!top || !(element.contains(top) || top.contains(element))) continue;
      let alpha = 1;
      for (let at: Element | null = element; at; at = at.parentElement) alpha *= Number(getComputedStyle(at).opacity);
      const [r, g, b, a] = rgba(style.color);
      const size = parseFloat(style.fontSize);
      const name = (at: Element | null) => at?.getAttribute("class")?.split(" ")[0] ?? at?.tagName.toLowerCase();
      found.push({
        text: text.slice(0, 40),
        at: `${name(element)} in ${name(element.parentElement)}`,
        needs: size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5,
        color: [r!, g!, b!],
        alpha: (alpha * a!) / 255,
        box: { x: box.x, y: box.y, width: box.width, height: box.height },
      });
    }
    return found;
  }, accepted);

  const transparent = await page.addStyleTag({
    content:
      "*, *::before, *::after { color: transparent !important; text-shadow: none !important; transition: none !important; animation: none !important; }",
  });
  const picture = (await page.screenshot({ scale: "css" })).toString("base64");
  await transparent.evaluate((style) => (style as unknown as Element).remove());
  await page.setViewportSize(viewport);
  return page.evaluate(
    async ({ picture, texts }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${picture}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      context.drawImage(image, 0, 0);
      const linear = (value: number) =>
        value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4;
      const luminance = ([r, g, b]: number[]) => 0.2126 * linear(r!) + 0.7152 * linear(g!) + 0.0722 * linear(b!);
      return texts
        .map(({ text, at, needs, color, alpha, box }) => {
          const { data } = context.getImageData(
            Math.floor(box.x),
            Math.floor(box.y),
            Math.ceil(box.width),
            Math.ceil(box.height),
          );
          const ratios: number[] = [];
          for (let i = 0; i < data.length; i += 4) {
            const behind = [data[i]!, data[i + 1]!, data[i + 2]!];
            const ink = color.map((value, channel) => value * alpha + behind[channel]! * (1 - alpha));
            const [one, two] = [luminance(ink), luminance(behind)];
            ratios.push((Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05));
          }
          ratios.sort((one, two) => one - two);
          return { text, contrast: Number(ratios[Math.floor(ratios.length / 10)]!.toFixed(2)), needs, at };
        })
        .filter(({ contrast, needs }) => contrast < needs);
    },
    { picture, texts },
  );
}
