import { describe, expect, it } from "vitest";
import { parseLegal } from "./parse";

const draft = `> **טיוטה, לבדיקת עורך דין, לא בתוקף**

# תנאים

**איך לקרוא את הטיוטה:** הערה למי שעורך את הקובץ.

גרסה: [מספר גרסה].

---

## 1. החשבון

שורה ראשונה
וההמשך שלה, עם **הדגשה** ועם \`Tempo\`.

- פריט אחד
  והמשך שלו
- פריט של [שם הסטודיו]

> **הערה לעורך הדין:** שאלה 20.
> עוד שורה.

| סוג | מה בדיוק | מאיפה |
|---|---|---|
| חשבון | מייל, **שם** | ממך |
| [ספק] | שולח | [מיקום] |

## 2. אחריות

[נוסח, לעורך הדין]
`;

const fills = { "[שם הסטודיו]": "הסטודיו", "[ספק]": null, "[מיקום]": null, "[נוסח, לעורך הדין]": "ייקבע." };

describe("parseLegal", () => {
  it("keeps the sections' text and leaves out the title, the preface and every note to the lawyer", () => {
    const sections = parseLegal(draft, fills);
    expect(sections.map((section) => section.title)).toEqual(["1. החשבון", "2. אחריות"]);
    expect(JSON.stringify(sections)).not.toMatch(/טיוטה|עורך|שאלה 20|עוד שורה|מספר גרסה/);
  });

  it("joins wrapped lines, in a paragraph and in a list", () => {
    expect(parseLegal(draft, fills)[0]!.blocks.slice(0, 2)).toEqual([
      { kind: "paragraph", text: "שורה ראשונה וההמשך שלה, עם **הדגשה** ועם `Tempo`." },
      { kind: "list", items: ["פריט אחד והמשך שלו", "פריט של הסטודיו"] },
    ]);
  });

  it("reads a table, and a row whose blank is empty is left out", () => {
    expect(parseLegal(draft, fills)[0]!.blocks[2]).toEqual({
      kind: "table",
      head: ["סוג", "מה בדיוק", "מאיפה"],
      rows: [["חשבון", "מייל, **שם**", "ממך"]],
    });
  });

  it("refuses a blank that nobody filled, so it never reaches a screen", () => {
    expect(() => parseLegal(draft, { ...fills, "[שם הסטודיו]": undefined as never })).toThrow("[שם הסטודיו]");
  });
});
