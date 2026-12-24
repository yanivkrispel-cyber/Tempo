import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LegalText, legalDocuments } from ".";
import { fillsNotUsed } from "./documents";
import { termsVersion } from "./version";

describe.each(["terms", "privacy"] as const)("the %s the apps show", (id) => {
  const document = legalDocuments[id];
  const html = renderToStaticMarkup(<LegalText document={id} />);

  it("has every section of docs/legal, each with text", () => {
    expect(document.sections.length).toBe(id === "terms" ? 14 : 11);
    document.sections.forEach((section, index) => {
      expect(section.title.startsWith(`${index + 1}. `), section.title).toBe(true);
      expect(section.blocks.length, section.title).toBeGreaterThan(0);
    });
  });

  it("shows no blank, no note to the lawyer, no draft mark and no Markdown sign", () => {
    expect(html).not.toMatch(/[[\]`|]|\*\*/);
    expect(html).not.toMatch(/עורך הדין|עורך דין|טיוטה|לאימות|docs\//);
  });

  it("names its version", () => {
    expect(html).toContain(`<bdi>${termsVersion}</bdi>`);
  });

  it("keeps Latin names apart from the Hebrew around them", () => {
    expect(html).toContain("<bdi>Tempo</bdi>");
  });
});

it("every filled blank is still in the drafts: a fill for a removed blank is dead text", () => {
  expect(fillsNotUsed()).toEqual([]);
});
