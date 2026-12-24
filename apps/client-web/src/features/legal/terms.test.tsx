import { focusManager } from "@tanstack/react-query";
import { termsVersion } from "@tempo/legal/version";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../app/App";
import { routes } from "../../app/routes";
import { apiStub, problem, sampleMe, signedInRoutes } from "../../test/api";
import { signedInAuth } from "../../test/auth";

const gate = "תנאי השימוש ומדיניות הפרטיות";
const accept = "קראתי ואני מסכים/ה";
const notAccepted = { currentVersion: termsVersion, accepted: false, acceptedAt: null };
// Built at runtime so the secret scan never sees a token-shaped literal (.gitleaksignore).
const secret = "tok_" + "a".repeat(40);

/** An API that keeps the acceptance: the session answers with what was accepted. */
function renderAt(url: string, override: Record<string, unknown> = {}, terms: unknown = notAccepted) {
  let current = terms;
  const api = apiStub({
    ...signedInRoutes,
    "POST /api/v1/session": () => Response.json({ ...sampleMe, terms: current }),
    "POST /api/v1/me/terms/accept": () => {
      current = { currentVersion: termsVersion, accepted: true, acceptedAt: "2026-12-24T20:00:00Z" };
      return Response.json(current);
    },
    ...override,
  });
  const router = createMemoryRouter(routes, { initialEntries: [url] });
  const auth = signedInAuth();
  render(<App router={router} auth={auth} apiUrl="https://api.test" fetch={api.fetch} />);
  return { api, router, auth };
}

const paths = (api: ReturnType<typeof apiStub>) =>
  api.requests.map((request) => `${request.method} ${new URL(request.url).pathname}`);

describe("the terms before the app (docs/43 section 2, N-1 to N-3)", () => {
  it.each(["/", "/book", "/bookings", "/inbox", "/profile", "/profile/health", `/invite#${secret}`, `/join#${secret}`])(
    "opens nothing at %s until they are accepted",
    async (url) => {
      const { api } = renderAt(url);
      expect(await screen.findByRole("heading", { level: 1, name: gate })).toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 2, name: "תנאי השימוש" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 2, name: "מדיניות הפרטיות" })).toBeInTheDocument();
      expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
      // Not one read of a studio, an invitation or a join link behind the screen.
      expect(paths(api)).toEqual(["POST /api/v1/session"]);
    },
  );

  it("accepts the version this app shows, and the page that was asked for opens", async () => {
    const { api, router } = renderAt("/profile");
    await userEvent.click(await screen.findByRole("button", { name: accept }));

    await waitFor(() => expect(screen.queryByRole("heading", { name: gate })).not.toBeInTheDocument());
    expect(await screen.findByRole("heading", { level: 1, name: "נגה רוזן" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/profile");
    // Whoever reads by ear lands on the page that opened, not on nothing: the button they pressed is gone.
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "נגה רוזן" })).toHaveFocus());
    expect(api.bodies[paths(api).indexOf("POST /api/v1/me/terms/accept")]).toEqual({ version: termsVersion });
  });

  it("asks nobody who accepted the current version", async () => {
    renderAt("/profile", {}, sampleMe.terms);
    expect(await screen.findByRole("heading", { level: 1, name: "נגה רוזן" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: gate })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: accept })).not.toBeInTheDocument();
  });

  it("asks for a refresh, not an acceptance, when the text of this app is not the current one", async () => {
    renderAt("/", {}, { ...notAccepted, currentVersion: "2027-01" });
    expect(await screen.findByText(/הנוסח התעדכן/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "רענון" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: accept })).not.toBeInTheDocument();
  });

  it("reads the account again when the version changed while the text was on the screen (409)", async () => {
    let sessions = 0;
    renderAt("/", {
      "POST /api/v1/session": () =>
        Response.json({ ...sampleMe, terms: sessions++ ? { ...notAccepted, currentVersion: "2027-01" } : notAccepted }),
      "POST /api/v1/me/terms/accept": problem(409, "terms.version_mismatch"),
    });
    await userEvent.click(await screen.findByRole("button", { name: accept }));
    expect(await screen.findByText(/הנוסח התעדכן/)).toBeInTheDocument();
  });

  it("stays closed and says so when the acceptance is not saved", async () => {
    renderAt("/", { "POST /api/v1/me/terms/accept": problem(500, "http.500") });
    await userEvent.click(await screen.findByRole("button", { name: accept }));
    expect(await screen.findByText("האישור לא נשמר. נסו שוב.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: gate })).toBeInTheDocument();
  });

  it("stays closed when the account comes without its terms, and does not say the wording changed", async () => {
    renderAt("/", { "POST /api/v1/session": { ...sampleMe, terms: undefined } });
    expect(await screen.findByRole("heading", { name: gate })).toBeInTheDocument();
    expect(screen.getByText("לא הצלחנו לטעון את תנאי השימוש. נסו שוב.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "ניסיון נוסף" })).toBeInTheDocument();
    expect(screen.queryByText(/הנוסח התעדכן/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: accept })).not.toBeInTheDocument();
  });

  it("asks the next person who signs in on the same page, whose account is not the last one's", async () => {
    let sessions = 0;
    const { auth, router } = renderAt("/profile", {
      "POST /api/v1/session": () => Response.json({ ...sampleMe, terms: sessions++ ? notAccepted : sampleMe.terms }),
    });
    expect(await screen.findByRole("heading", { level: 1, name: "נגה רוזן" })).toBeInTheDocument();
    // The session ends inside the page (a refused refresh or a 401), with no page load to drop what was read.
    act(() => auth.forget());
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    act(() => auth.adopt({ accessToken: "next", refreshToken: "next", expiresIn: 3600 }));
    await act(() => router.navigate("/profile"));

    expect(await screen.findByRole("heading", { level: 1, name: gate })).toBeInTheDocument();
    expect(sessions).toBe(2);
  });

  it("asks again in an app left open since before the terms changed, when it is looked at again", async () => {
    let sessions = 0;
    renderAt("/profile", {
      "POST /api/v1/session": () => Response.json({ ...sampleMe, terms: sessions++ ? notAccepted : sampleMe.terms }),
    });
    expect(await screen.findByRole("heading", { level: 1, name: "נגה רוזן" })).toBeInTheDocument();
    const later = Date.now() + 13 * 3_600_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => later);
    try {
      act(() => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
      expect(await screen.findByRole("heading", { level: 1, name: gate })).toBeInTheDocument();
    } finally {
      clock.mockRestore();
      focusManager.setFocused(undefined);
    }
  });

  it("moves the focus to its title when it takes the place of a screen", async () => {
    renderAt("/");
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: gate })).toHaveFocus());
  });

  it("lets whoever does not agree sign out", async () => {
    renderAt("/");
    const bar = (await screen.findByRole("button", { name: accept })).parentElement!;
    expect(within(bar).getByRole("button", { name: "התנתקות" })).toBeInTheDocument();
  });
});

describe("the documents after the acceptance", () => {
  it.each(["תנאי השימוש", "מדיניות הפרטיות"])("opens %s from the profile", async (title) => {
    renderAt("/profile", {}, sampleMe.terms);
    await userEvent.click(await screen.findByRole("button", { name: title }));
    const dialog = await screen.findByRole("dialog", { name: title });
    expect((await within(dialog).findAllByRole("heading", { level: 3 })).length).toBeGreaterThan(10);
  });
});
