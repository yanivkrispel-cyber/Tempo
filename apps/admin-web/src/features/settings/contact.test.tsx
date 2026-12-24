import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { App } from "../../app/App";
import { routes } from "../../app/routes";
import { apiStub, json, membershipAs, problem, sampleMe } from "../../test/api";
import { signedInAuth } from "../../test/auth";

const studio = sampleMe.memberships[0]!;
const base = `/api/v1/organizations/${studio.organization.id}`;
const none = { phone: null, whatsapp: null, email: null, address: null };
const full = {
  phone: "+97231234567",
  whatsapp: "+972501234567",
  email: "hello@example.com",
  address: "הרצל 1, תל אביב",
};

const organization = (overrides: Record<string, unknown> = {}) => ({
  ...studio.organization,
  countryCode: "IL",
  defaultLocale: "he-IL",
  timeZone: "Asia/Jerusalem",
  currencyCode: "ILS",
  joinLinkEnabled: true,
  createdAt: "2026-10-01T08:00:00Z",
  version: "3",
  contact: none,
  ...overrides,
});

async function open(routesForApi: Record<string, unknown>, role: "owner" | "staff" = "owner") {
  const api = apiStub({ "POST /api/v1/session": { ...sampleMe, memberships: [membershipAs(role)] }, ...routesForApi });
  const router = createMemoryRouter(routes, { initialEntries: ["/o/neshima/settings"] });
  render(<App router={router} auth={signedInAuth()} apiUrl="https://api.test" fetch={api.fetch} />);
  const card = await screen.findByRole("region", { name: "יצירת קשר" });
  const field = (name: string) => within(card).findByRole("textbox", { name });
  const save = () => within(card).getByRole("button", { name: "שמירה" });
  const patches = () => api.requests.flatMap((request, i) => (request.method === "PATCH" ? [api.bodies[i]] : []));
  return { api, card, field, save, patches };
}

describe("the studio's contact in the settings (docs/43 section 3, N-5)", () => {
  it("saves all four fields, an empty one as null, with If-Match", async () => {
    const { api, field, save, patches } = await open({
      [`GET ${base}`]: organization(),
      [`PATCH ${base}`]: () => json(organization({ contact: { ...full, address: null }, version: "4" })),
    });
    expect(await field("טלפון")).toHaveValue("");
    expect(save()).toBeDisabled();
    await userEvent.type(await field("טלפון"), " 03-123-4567 ");
    await userEvent.type(await field("וואטסאפ"), "050-123-4567");
    await userEvent.type(await field("מייל"), "hello@example.com");
    await userEvent.click(save());

    expect(await screen.findByText("פרטי הקשר נשמרו")).toBeInTheDocument();
    expect(patches()).toEqual([
      { contact: { phone: "03-123-4567", whatsapp: "050-123-4567", email: "hello@example.com", address: null } },
    ]);
    expect(api.requests.find((request) => request.method === "PATCH")!.headers.get("If-Match")).toBe("3");
    // What the API stored, as people read it here.
    expect(await field("וואטסאפ")).toHaveValue("050-123-4567");
    expect(save()).toBeDisabled();
  });

  it("clears a field", async () => {
    const { field, save, patches } = await open({
      [`GET ${base}`]: organization({ contact: full }),
      [`PATCH ${base}`]: () => json(organization({ contact: { ...full, email: null }, version: "4" })),
    });
    expect(await field("טלפון")).toHaveValue("03-123-4567");
    await userEvent.clear(await field("מייל"));
    await userEvent.click(save());
    await waitFor(() =>
      expect(patches()).toEqual([
        { contact: { phone: "03-123-4567", whatsapp: "050-123-4567", email: null, address: full.address } },
      ]),
    );
  });

  it.each([
    ["phone", "טלפון", /מספר הטלפון לא תקין/],
    ["whatsapp", "וואטסאפ", /צריך מספר נייד/],
    ["email", "מייל", /כתובת המייל לא תקינה/],
    ["address", "כתובת", /כתובת בשורה אחת/],
  ])("says what is wrong at the field itself: %s", async (key, label, message) => {
    const { card, field, save } = await open({
      [`GET ${base}`]: organization(),
      [`PATCH ${base}`]: problem(400, `contact.${key}.invalid`),
    });
    await userEvent.type(await field(label), "x");
    await userEvent.click(save());
    await waitFor(async () => expect(await field(label)).toHaveAccessibleDescription(message));
    // The attribute itself: toBeValid() would also apply the browser's own check of an email field.
    expect(await field(label)).toHaveAttribute("aria-invalid", "true");
    // Focus goes to it, so a screen reader reads the message and a phone scrolls to it.
    expect(await field(label)).toHaveFocus();
    // Not a second time above the button, and gone once the field changes.
    expect(within(card).getAllByText(message)).toHaveLength(1);
    await userEvent.type(await field(label), "y");
    expect(await field(label)).not.toHaveAttribute("aria-invalid", "true");
  });

  it("keeps a studio name that is not saved yet, and the contact when the name is saved", async () => {
    let saved = organization();
    const { field, save } = await open({
      [`GET ${base}`]: () => json(saved),
      [`PATCH ${base}`]: async (request: Request) => {
        saved = { ...saved, ...((await request.json()) as object), version: String(Number(saved.version) + 1) };
        return json(saved);
      },
    });
    const name = await screen.findByRole("textbox", { name: /שם הסטודיו/ });
    await userEvent.type(name, " החדש");
    await userEvent.type(await field("כתובת"), "הרצל 1");
    await userEvent.click(save());
    expect(await screen.findByText("פרטי הקשר נשמרו")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: /שם הסטודיו/ })).toHaveValue(`${studio.organization.displayName} החדש`);

    await userEvent.type(await field("מייל"), "a@example.com");
    const details = screen.getByRole("region", { name: "הגדרות הסטודיו" });
    await userEvent.click(within(details).getByRole("button", { name: "שמירה" }));
    expect(await screen.findByText("ההגדרות נשמרו")).toBeInTheDocument();
    expect(await field("מייל")).toHaveValue("a@example.com");
  });

  it("saves on the second try after someone else changed the studio, and keeps what was typed", async () => {
    let version = 3;
    const { api, field, save } = await open({
      [`GET ${base}`]: () => json(organization({ version: String(version) })),
      [`PATCH ${base}`]: () => {
        // Another person saved the studio's name in between, once.
        if (version === 3) {
          version = 4;
          return Response.json({ title: "conflict", status: 409, code: "concurrency.conflict" }, { status: 409 });
        }
        return json(organization({ version: "5", contact: { ...none, email: "a@example.com" } }));
      },
    });
    await userEvent.type(await field("מייל"), "a@example.com");
    await userEvent.click(save());
    expect(await screen.findByText("מישהו אחר שינה את הפרטים בינתיים. בדקו אותם ושמרו שוב.")).toBeInTheDocument();
    expect(await field("מייל")).toHaveValue("a@example.com");
    await userEvent.click(save());
    expect(await screen.findByText("פרטי הקשר נשמרו")).toBeInTheDocument();
    const sent = api.requests.filter((request) => request.method === "PATCH").map((r) => r.headers.get("If-Match"));
    expect(sent).toEqual(["3", "4"]);
  });

  it("is read only for staff", async () => {
    const { card, field } = await open({ [`GET ${base}`]: organization({ contact: full }) }, "staff");
    // Read only, not disabled: it can still be read by ear and copied.
    expect(await field("טלפון")).toHaveAttribute("readonly");
    expect(await field("טלפון")).toBeEnabled();
    expect(within(card).queryByRole("button", { name: "שמירה" })).not.toBeInTheDocument();
  });

  it("is in the page's index", async () => {
    await open({ [`GET ${base}`]: organization() });
    const index = screen.getByRole("navigation", { name: "חלקי ההגדרות" });
    expect(within(index).getByRole("link", { name: "יצירת קשר" })).toHaveAttribute("href", "#settings-contact");
  });
});
