import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { passTakenText, passUseText, waitPassText } from "./passText";
import type { PassSummary } from "./studio";

const card = (entriesLeft: number): PassSummary => ({
  id: "00000000-0000-4000-8000-000000000001",
  name: "כרטיסייה 10",
  kind: "punch_card",
  endsOn: "2027-02-22",
  entriesLeft,
});
const membership: PassSummary = { ...card(0), name: "מנוי חודשי", kind: "membership", entriesLeft: null };
const text = (node: ReactNode) => render(<p>{node}</p>).container.textContent;

// Studios name a product by its kind ("כרטיסייה 10", "מנוי חודשי"), so a sentence never says the kind before the name.
describe("a sentence about a pass", () => {
  it.each([
    ["books with entries to spare", passUseText(card(6)), "כרטיסייה 10: תנוצל כניסה אחת. אחרי ההרשמה יישארו 5 כניסות."],
    ["books and leaves one", passUseText(card(2)), "כרטיסייה 10: תנוצל כניסה אחת. אחרי ההרשמה תישאר כניסה אחת."],
    ["books with the last entry", passUseText(card(1)), "כרטיסייה 10: תנוצל הכניסה האחרונה."],
    ["books on a membership", passUseText(membership), "מנוי חודשי: השיעור כלול. בתוקף עד 22.02.2027."],
    ["waits", waitPassText(card(6)), "כרטיסייה 10: בהמתנה לא נוצלת כניסה. אם יתפנה מקום, תנוצל כניסה אחת."],
    ["waits on a membership", waitPassText(membership), "מנוי חודשי: בהמתנה לא נוצל דבר. אם יתפנה מקום, השיעור כלול."],
    ["booked", passTakenText(card(5)), "כרטיסייה 10: נשארו 5 כניסות."],
    ["booked with the last entry", passTakenText(card(0)), "כרטיסייה 10: זו הייתה הכניסה האחרונה."],
    ["booked on a membership", passTakenText(membership), "מנוי חודשי: השיעור כלול."],
  ])("%s", (_, sentence, expected) => {
    expect(text(sentence)).toBe(expected);
  });
});
