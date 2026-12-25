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

describe("the accessibility statement the apps show (board #746, O1-2)", () => {
  const document = legalDocuments.accessibility;
  const html = renderToStaticMarkup(<LegalText document="accessibility" />);

  it("has its six sections, each with text", () => {
    expect(document.sections.map((section) => section.title)).toEqual([
      "1. על מה ההצהרה חלה",
      "2. לפי מה אנחנו בודקים",
      "3. מה נבדק בכל שינוי",
      "4. מה עוד לא נבדק, ומה ידוע לנו",
      "5. נתקלת בבעיה?",
      "6. עדכון",
    ]);
    document.sections.forEach((section) => expect(section.blocks.length, section.title).toBeGreaterThan(0));
  });

  it("says it is a draft, has no terms version, and no blank, note or Markdown sign", () => {
    expect(html).toContain("טיוטה שעוד לא אושרה משפטית");
    expect(html).not.toContain(termsVersion);
    expect(html).not.toMatch(/[[\]`|]|\*\*/);
    expect(html).not.toMatch(/עורך הדין|עורך דין|לאימות|docs\//);
  });

  it("tells how to report a problem through the studio", () => {
    expect(html).toContain("פניות: פונים לסטודיו.");
  });
});

it("every filled blank is still in the drafts: a fill for a removed blank is dead text", () => {
  expect(fillsNotUsed()).toEqual([]);
});
