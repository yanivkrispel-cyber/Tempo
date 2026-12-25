import type { AuthClient } from "@tempo/api-client/auth";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { App } from "../app/App";
import { routes } from "../app/routes";
import { apiStub, problem, sampleMe } from "../test/api";
import { memoryStorage, signedInAuth, signedOutAuth } from "../test/auth";

// Built at runtime so the secret scan never sees a token-shaped literal (.gitleaksignore).
const token = "tok_" + "a".repeat(40);
const code = "join_" + "b".repeat(20);
const studio = { id: "0199e5a1-0000-7000-8000-000000000003", displayName: "סטודיו נשימה" };
const membership = sampleMe.memberships[0]!;

const invitation = {
  organization: studio,
  role: "client",
  invitedByDisplayName: "דנה כהן",
  expiresAt: "2026-10-22T09:00:00Z",
};

function renderAt(url: string, auth: AuthClient, routesForApi: Record<string, unknown>) {
  const api = apiStub({ "POST /api/v1/session": sampleMe, ...routesForApi });
  const router = createMemoryRouter(routes, { initialEntries: [url] });
  render(<App router={router} auth={auth} apiUrl="https://api.test" fetch={api.fetch} />);
  return { router, api };
}

describe("/invite", () => {
  it("keeps the token through sign-in and shows the invitation when the visitor comes back", async () => {
    const redirect = vi.fn();
    const flowStorage = memoryStorage();
    const first = renderAt(`/invite#${token}`, signedOutAuth({ redirect, flowStorage }), {});
    // The accessibility statement is a tap away before signing in (#746 O1-2).
    expect(await screen.findByRole("link", { name: "הצהרת נגישות" })).toHaveAttribute("href", "/accessibility");
    await userEvent.click(await screen.findByRole("button", { name: "התחברות" }));
    await waitFor(() => expect(redirect).toHaveBeenCalledOnce());
    expect(JSON.parse(flowStorage.getItem("tempo.client-web.signin")!)).toMatchObject({ returnTo: "/invite" });
    expect(first.api.requests).toHaveLength(0);
    first.router.dispose();

    // Back from the Hosted UI: /invite without a fragment, now signed in.
    const second = renderAt("/invite", signedInAuth(), { "POST /api/v1/invitations/preview": invitation });
    expect(await screen.findByRole("heading", { name: "הוזמנת לסטודיו נשימה" })).toBeInTheDocument();
    expect(screen.getByText(/הזמנה מאת דנה כהן · תפקיד: מתאמן · בתוקף עד 22.10.2026/)).toBeInTheDocument();
    const preview = second.api.requests.findIndex((request) => request.url.endsWith("/invitations/preview"));
    expect(second.api.bodies[preview]).toEqual({ token });
  });

  it("accepts, refreshes the account and opens the home screen", async () => {
    const { router, api } = renderAt(`/invite#${token}`, signedInAuth(), {
      "POST /api/v1/invitations/preview": invitation,
      "POST /api/v1/invitations/accept": membership,
    });
    await userEvent.click(await screen.findByRole("button", { name: "אישור ההצטרפות" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(await screen.findByText("הצטרפת לסטודיו נשימה")).toBeInTheDocument();
    const accept = api.requests.findIndex((request) => request.url.endsWith("/invitations/accept"));
    expect(api.bodies[accept]).toEqual({ token });
    expect(api.requests.filter((request) => request.url.endsWith("/session")).length).toBe(2);
    expect(window.sessionStorage.getItem("tempo.client-web.pending-invite")).toBeNull();
    // The generic app opens on the studio just joined (docs/35 W-5).
    expect(window.localStorage.getItem("tempo.client-web.studio")).toBe(membership.organization.id);
  });

  it("asks an account with no name for one before accepting (P3 F3)", async () => {
    const { api } = renderAt(`/invite#${token}`, signedInAuth(), {
      "POST /api/v1/session": { ...sampleMe, displayName: "  " },
      "POST /api/v1/invitations/preview": invitation,
      "PATCH /api/v1/me": { ...sampleMe, displayName: "מאיה ברק" },
      "POST /api/v1/invitations/accept": membership,
    });
    await userEvent.type(await screen.findByRole("textbox", { name: /איך קוראים לך/ }), "מאיה ברק");
    await userEvent.click(screen.getByRole("button", { name: "אישור ההצטרפות" }));
    await waitFor(() => expect(api.requests.some((request) => request.url.endsWith("/invitations/accept"))).toBe(true));
    const patch = api.requests.findIndex((request) => request.method === "PATCH");
    expect(api.bodies[patch]).toEqual({ displayName: "מאיה ברק" });
  });

  it("says when the invitation is gone and forgets the token", async () => {
    renderAt(`/invite#${token}`, signedInAuth(), {
      "POST /api/v1/invitations/preview": problem(404, "invitation.not_found"),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("ההזמנה לא נמצאה");
    await waitFor(() => expect(window.sessionStorage.getItem("tempo.client-web.pending-invite")).toBeNull());
  });

  it("offers another account when the invitation was sent to a different email", async () => {
    renderAt(`/invite#${token}`, signedInAuth(), {
      "POST /api/v1/invitations/preview": invitation,
      "POST /api/v1/invitations/accept": problem(403, "invitation.email_mismatch"),
    });
    await userEvent.click(await screen.findByRole("button", { name: "אישור ההצטרפות" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("ההזמנה נשלחה לכתובת מייל אחרת");
    expect(screen.getByRole("button", { name: "התחברות עם חשבון אחר" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "אישור ההצטרפות" })).not.toBeInTheDocument();
  });

  it("forgets the first account's push and keys on the way to another one, and keeps the invitation (#541 SR-33)", async () => {
    window.localStorage.setItem("tempo.push.subscriptions", JSON.stringify({ [studio.id]: "sub-1" }));
    window.localStorage.setItem(`tempo.client-web.passes.${studio.id}`, "1");
    const auth = signedInAuth();
    const signOut = vi.spyOn(auth, "signOut").mockImplementation(() => Promise.resolve());
    const { api } = renderAt(`/invite#${token}`, auth, {
      "POST /api/v1/invitations/preview": invitation,
      "POST /api/v1/invitations/accept": problem(403, "invitation.email_mismatch"),
      [`DELETE /api/v1/organizations/${studio.id}/me/push-subscriptions/sub-1`]: () =>
        new Response(null, { status: 204 }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "אישור ההצטרפות" }));
    await userEvent.click(await screen.findByRole("button", { name: "התחברות עם חשבון אחר" }));
    await waitFor(() => expect(signOut).toHaveBeenCalled());
    expect(
      api.requests.some((request) => request.method === "DELETE" && request.url.endsWith("/push-subscriptions/sub-1")),
    ).toBe(true);
    expect(window.localStorage.getItem("tempo.push.subscriptions")).toBeNull();
    expect(window.localStorage.getItem(`tempo.client-web.passes.${studio.id}`)).toBeNull();
    // The other account accepts the same invitation after its sign-in.
    expect(window.sessionStorage.getItem("tempo.client-web.pending-invite")).not.toBeNull();
  });

  it("asks to wait after too many attempts", async () => {
    renderAt(`/invite#${token}`, signedInAuth(), {
      "POST /api/v1/invitations/preview": problem(429, "rate_limited", { "Retry-After": "120" }),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("יותר מדי ניסיונות. נסו שוב בעוד 2 דקות.");
  });
});

describe("/join", () => {
  it("previews the studio, joins and opens the home screen", async () => {
    const { router, api } = renderAt(`/join#${code}`, signedInAuth(), {
      "POST /api/v1/join/preview": { organization: studio },
      "POST /api/v1/join": membership,
    });
    expect(await screen.findByRole("heading", { name: "הצטרפות לסטודיו נשימה" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "הצטרפות" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(await screen.findByText("הצטרפת לסטודיו נשימה")).toBeInTheDocument();
    const join = api.requests.findIndex((request) => new URL(request.url).pathname === "/api/v1/join");
    expect(api.bodies[join]).toEqual({ code });
    expect(window.localStorage.getItem("tempo.client-web.studio")).toBe(membership.organization.id);
  });

  it("asks an account with no name for one and saves it before joining (P3 F3)", async () => {
    const nameless = { ...sampleMe, displayName: null };
    const { router, api } = renderAt(`/join#${code}`, signedInAuth(), {
      "POST /api/v1/session": nameless,
      "POST /api/v1/join/preview": { organization: studio },
      "PATCH /api/v1/me": { ...sampleMe, displayName: "מאיה ברק" },
      "POST /api/v1/join": membership,
    });
    await userEvent.click(await screen.findByRole("button", { name: "הצטרפות" }));
    expect(screen.getByRole("textbox", { name: /איך קוראים לך/ })).toHaveAccessibleDescription(
      "כתבו את השם שלכם, כך הסטודיו יידע מי הצטרף.",
    );
    expect(api.requests.some((request) => request.url.endsWith("/api/v1/join"))).toBe(false);

    await userEvent.type(screen.getByRole("textbox", { name: /איך קוראים לך/ }), " מאיה ברק ");
    await userEvent.click(screen.getByRole("button", { name: "הצטרפות" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    const paths = api.requests.map((request) => `${request.method} ${new URL(request.url).pathname}`);
    const patch = paths.indexOf("PATCH /api/v1/me");
    expect(api.bodies[patch]).toEqual({ displayName: "מאיה ברק" });
    expect(patch).toBeLessThan(paths.indexOf("POST /api/v1/join"));
  });

  it("does not ask an account that has a name", async () => {
    renderAt(`/join#${code}`, signedInAuth(), { "POST /api/v1/join/preview": { organization: studio } });
    await screen.findByRole("heading", { name: "הצטרפות לסטודיו נשימה" });
    expect(screen.queryByRole("textbox", { name: /איך קוראים לך/ })).not.toBeInTheDocument();
  });

  it("says when the link was replaced", async () => {
    renderAt(`/join#${code}`, signedInAuth(), { "POST /api/v1/join/preview": problem(404, "organization.not_found") });
    expect(await screen.findByRole("alert")).toHaveTextContent("הקישור לא תקין או שהוחלף");
    expect(screen.queryByRole("button", { name: "הצטרפות" })).not.toBeInTheDocument();
  });
});
