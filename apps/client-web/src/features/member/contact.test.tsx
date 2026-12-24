import { render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { App } from "../../app/App";
import { routes } from "../../app/routes";
import { apiStub, problem } from "../../test/api";
import { signedInAuth } from "../../test/auth";
import { createStudio, organizationId, testNow } from "../../test/studio";

const path = `GET /api/v1/organizations/${organizationId}`;
const none = { phone: null, whatsapp: null, email: null, address: null };

function openProfile(contact: unknown, failing = false) {
  const studio = createStudio();
  const record = studio.routes[path] as object;
  const api = apiStub({
    ...studio.routes,
    [path]: failing ? problem(500, "http.500") : { ...record, contact },
  });
  const router = createMemoryRouter(routes, { initialEntries: ["/profile"] });
  render(<App router={router} auth={signedInAuth()} apiUrl="https://api.test" fetch={api.fetch} now={testNow} />);
}

const card = () => screen.findByRole("region", { name: "יצירת קשר עם הסטודיו" });

describe("how a member reaches the studio (docs/43 section 3, N-5)", () => {
  it("offers a call, WhatsApp and an email, and shows the address", async () => {
    openProfile({
      phone: "+97231234567",
      whatsapp: "+972501234567",
      email: "hello@example.com",
      address: "הרצל 1, תל אביב",
    });
    const contact = await card();
    const link = (name: RegExp) => within(contact).getByRole("link", { name });
    expect(link(/^טלפון 03-123-4567/)).toHaveAttribute("href", "tel:+97231234567");
    expect(link(/^וואטסאפ 050-123-4567/)).toHaveAttribute("href", "https://wa.me/972501234567");
    expect(link(/^וואטסאפ.*נפתח בחלון חדש/)).toHaveAttribute("target", "_blank");
    expect(link(/^מייל hello@example.com/)).toHaveAttribute("href", "mailto:hello@example.com");
    expect(contact).toHaveTextContent("כתובתהרצל 1, תל אביב");
    // Numbers and addresses in Latin letters keep their order inside the Hebrew.
    expect(within(contact).getByText("03-123-4567").tagName).toBe("BDI");
  });

  it("keeps the plus of a number from abroad at its start", async () => {
    openProfile({ ...none, phone: "+442071234567" });
    const number = within(await card()).getByText(/^\+44/);
    expect(number).toHaveAttribute("dir", "ltr");
  });

  it("shows only what the studio filled in", async () => {
    openProfile({ ...none, whatsapp: "+972501234567" });
    const contact = await card();
    expect(within(contact).getAllByRole("link")).toHaveLength(1);
    expect(contact).not.toHaveTextContent("כתובת");
  });

  it.each([
    ["nothing is filled in", none, false],
    ["the API does not send it", undefined, false],
    ["the read fails", none, true],
  ])("is not there when %s, and the rest of the profile is", async (_case, contact, failing) => {
    openProfile(contact, failing);
    expect(await screen.findByRole("region", { name: "חשבון" }, { timeout: 5_000 })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("region", { name: "יצירת קשר עם הסטודיו" })).not.toBeInTheDocument());
  });

  it("puts no part of an odd email into the link's own parameters", async () => {
    openProfile({ ...none, email: "a?bcc=b@example.com" });
    expect(within(await card()).getByRole("link")).toHaveAttribute("href", "mailto:a%3Fbcc%3Db@example.com");
  });
});
