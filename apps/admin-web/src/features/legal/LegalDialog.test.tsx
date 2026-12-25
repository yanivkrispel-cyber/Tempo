import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { LegalDialog } from "./LegalDialog";

const failed = "לא הצלחנו לטעון את הטקסט. בדקו את החיבור ונסו שוב.";

describe("the terms or the privacy policy over a screen", () => {
  it("opens at the top: the focus is on the text, not on the button after it", async () => {
    render(<LegalDialog document="privacy" onClose={() => undefined} />);
    const dialog = screen.getByRole("dialog", { name: "מדיניות הפרטיות" });
    expect(await screen.findByRole("heading", { name: "8. הזכויות שלך" })).toBeInTheDocument();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    expect(screen.getByRole("button", { name: "סגירה" })).not.toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "סגירה" })).toHaveFocus();
  });

  it("says so when the text does not load, leaves the screen under it alone, and tries again", async () => {
    const onClose = vi.fn();
    const load = vi.fn(() => import("@tempo/legal"));
    load.mockRejectedValueOnce(new TypeError("Failed to fetch dynamically imported module"));
    render(
      <>
        <input aria-label="תשובה" defaultValue="לא" />
        <LegalDialog document="terms" onClose={onClose} load={load} />
      </>,
    );
    expect(await screen.findByText(failed)).toBeInTheDocument();
    expect(screen.getByLabelText("תשובה")).toHaveValue("לא");

    await userEvent.click(screen.getByRole("button", { name: "ניסיון נוסף" }));
    expect(await screen.findByRole("heading", { name: "7. מה אסור" })).toBeInTheDocument();
    expect(screen.queryByText(failed)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "סגירה" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("points to a refresh when trying again does not help: after a deploy the old page's text is gone", async () => {
    const load = () => Promise.reject(new TypeError("Failed to fetch dynamically imported module"));
    render(<LegalDialog document="terms" onClose={() => undefined} load={load} />);
    expect(await screen.findByText(failed)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "רענון העמוד" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "ניסיון נוסף" }));
    expect(await screen.findByRole("button", { name: "רענון העמוד" })).toBeInTheDocument();
    expect(screen.getByText(/מה שמילאתם ולא נשמר יימחק/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "ניסיון נוסף" })).toBeInTheDocument();
  });
});
