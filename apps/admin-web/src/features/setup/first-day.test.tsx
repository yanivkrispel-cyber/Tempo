import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { App } from "../../app/App";
import { routes } from "../../app/routes";
import { apiStub, sampleMe } from "../../test/api";
import { signedInAuth } from "../../test/auth";
import { permissionsFor } from "../../test/permissions";

// The first day of a studio (board #708): every list is empty, and each empty list says what to do next.
const studio = sampleMe.memberships[0]!;
const base = `/api/v1/organizations/${studio.organization.id}`;
const none = { items: [], nextBefore: null };

function open(path: string, role: "owner" | "staff" = "owner") {
  const api = apiStub({
    "POST /api/v1/session": {
      ...sampleMe,
      memberships: [{ ...studio, role, roles: [], permissions: permissionsFor[role] }],
    },
    [`GET ${base}`]: { ...studio.organization, timeZone: "Asia/Jerusalem", joinLinkEnabled: false, version: "1" },
    ...Object.fromEntries(
      ["people", "tags", "pass-products", "rooms", "class-types", "schedule-templates", "sessions", "members"].map(
        (list) => [`GET ${base}/${list}`, none],
      ),
    ),
  });
  const router = createMemoryRouter(routes, { initialEntries: [`/o/neshima/${path}`] });
  render(<App router={router} auth={signedInAuth()} apiUrl="https://api.test" fetch={api.fetch} />);
}

/** The empty state around its title. */
const empty = async (title: string) => (await screen.findByText(title)).parentElement!;

describe("a new studio's empty lists lead to the next step", () => {
  it("people: the join link, and only to who can send it", async () => {
    open("people");
    const state = await empty("עוד אין אנשים בסטודיו.");
    expect(within(state).getByRole("link", { name: "לקישור ההצטרפות" })).toHaveAttribute(
      "href",
      "/o/neshima/invitations",
    );
    expect(state).toHaveTextContent("ייבוא מקובץ");
  });

  it("people: a search that finds no one is not a first day", async () => {
    open("people");
    await userEvent.type(await screen.findByRole("searchbox"), "נועה");
    expect(await screen.findByText("לא נמצא אף אחד.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "לקישור ההצטרפות" })).not.toBeInTheDocument();
  });

  it.each([
    ["passes", "עוד אין כרטיסיות או מנויים.", "מוצר חדש"],
    ["rooms", "עוד אין חדרים.", "חדר חדש"],
  ])("%s: opens the form from the empty state", async (path, title, button) => {
    open(path);
    await userEvent.click(within(await empty(title)).getByRole("button", { name: button }));
    expect(await screen.findByRole("dialog", { name: button })).toBeInTheDocument();
  });

  it("weekly classes: to the schedule, where they are made", async () => {
    open("weekly-classes");
    const state = await empty("עוד אין שיעורים קבועים.");
    expect(within(state).getByRole("link", { name: "למערכת השבועית" })).toHaveAttribute("href", "/o/neshima/schedule");
  });

  it("a new class without a class type: to the class types", async () => {
    open("schedule");
    await userEvent.click(within(await empty("אין שיעורים בשבוע הזה.")).getByRole("button", { name: "שיעור חדש" }));
    const dialog = await screen.findByRole("dialog", { name: "שיעור חדש" });
    expect(await within(dialog).findByRole("link", { name: "לסוגי השיעורים" })).toHaveAttribute(
      "href",
      "/o/neshima/class-types",
    );
  });

  it("offers nothing a role cannot do", async () => {
    open("people", "staff");
    const state = await empty("עוד אין אנשים בסטודיו.");
    expect(within(state).queryByRole("link")).not.toBeInTheDocument();
  });
});
