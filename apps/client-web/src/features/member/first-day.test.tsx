import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { App } from "../../app/App";
import { routes } from "../../app/routes";
import { apiStub, json } from "../../test/api";
import { signedInAuth } from "../../test/auth";
import { createStudio, organizationId, testNow } from "../../test/studio";

// The timetable on a day without classes (board #708): it leads to the next day that has one.
function openBook(day: string, keep: (localDate: string) => boolean) {
  const studio = createStudio();
  const path = `GET /api/v1/organizations/${organizationId}/sessions`;
  const all = studio.routes[path] as (request: Request) => Response;
  const api = apiStub({
    ...studio.routes,
    [path]: async (request: Request) => {
      const { items } = (await all(request).json()) as { items: { localDate: string }[] };
      return json({ items: items.filter((session) => keep(session.localDate)) });
    },
  });
  const router = createMemoryRouter(routes, { initialEntries: [`/book?day=${day}`] });
  render(<App router={router} auth={signedInAuth()} apiUrl="https://api.test" fetch={api.fetch} now={testNow} />);
}

const empty = async (title: string) => (await screen.findByText(title)).parentElement!;

describe("a day without classes", () => {
  it("leads to the next day that has one", async () => {
    // Today is Tuesday 13.10, and only tomorrow has classes.
    openBook("2026-10-13", (date) => date === "2026-10-14");
    const state = await empty("אין עוד שיעורים היום");
    await userEvent.click(within(state).getByRole("button", { name: "לשיעורים של מחר" }));
    expect(await screen.findByRole("list", { name: "שיעורים, מחר" })).toBeInTheDocument();
  });

  it("leads to the next week when this one has no more, and at the end says when classes come", async () => {
    openBook("2026-10-13", () => false);
    await userEvent.click(within(await empty("אין עוד שיעורים היום")).getByRole("button", { name: "לשבוע הבא" }));
    const last = await empty("אין שיעורים ביום הזה");
    expect(within(last).queryByRole("button")).not.toBeInTheDocument();
    expect(last).toHaveTextContent("כשהסטודיו יפתח שיעורים, הם יופיעו כאן.");
  });
});
