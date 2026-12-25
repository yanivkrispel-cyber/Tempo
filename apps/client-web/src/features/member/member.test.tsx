import type { AuthClient } from "@tempo/api-client/auth";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../app/App";
import { routes } from "../../app/routes";
import { apiStub, problem, sampleMe } from "../../test/api";
import { recordingContext } from "../../test/canvas";
import { signedInAuth } from "../../test/auth";
import {
  bookingIdOf,
  card,
  createStudio,
  organizationId,
  pastBookings,
  sessionIds,
  testNow,
  type StudioOptions,
} from "../../test/studio";

function renderAt(url: string, { auth = signedInAuth(), ...options }: StudioOptions & { auth?: AuthClient } = {}) {
  const studio = createStudio(options);
  const api = apiStub(studio.routes);
  const router = createMemoryRouter(routes, { initialEntries: [url] });
  render(
    <div dir="rtl">
      <App router={router} auth={auth} apiUrl="https://api.test" fetch={api.fetch} now={testNow} />
    </div>,
  );
  return { router, studio, api };
}

/** A toast whose message has inline markup (a pass name in its own <bdi>). */
const findToast = (text: string) =>
  screen.findByText(
    (_, element) => element?.parentElement?.classList.contains("tp-toast") === true && element.textContent === text,
  );

const titles = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((item) => item.querySelector(".tp-class__title")?.textContent);

describe("member home", () => {
  it("greets the member and shows the next booked class in the studio's time", async () => {
    renderAt("/");
    expect(
      await screen.findByRole("heading", { level: 1, name: /^(בוקר טוב|צהריים טובים|ערב טוב), נגה$/ }),
    ).toBeInTheDocument();
    expect(screen.getByText("סטודיו נשימה · יום שלישי, 13.10")).toBeInTheDocument();

    const next = await screen.findByRole("region", { name: "פילאטיס מכשירים" });
    expect(next).toHaveTextContent("השיעור הבא שלך");
    expect(next).toHaveTextContent("היום 13:00");
    expect(next).toHaveTextContent("עם דנה אלון · 50 דקות · חדר המכשירים");
    // The link is named by what it shows, the day and the class (#711), so voice control finds it by its words.
    expect(within(next).getByRole("link", { name: /^היום 13:00 פילאטיס מכשירים/ })).toHaveAttribute(
      "href",
      `/classes/${sessionIds.reformer}`,
    );
  });

  it("opens the check-in pass from the installed app's shortcut, and closing it drops the shortcut", async () => {
    const studio = createStudio();
    studio.routes[`GET /api/v1/organizations/${organizationId}/me/checkin-code`] = {
      code: "c0de",
      validForSeconds: 30,
    };
    const router = createMemoryRouter(routes, { initialEntries: ["/?open=checkin"] });
    render(
      <App
        router={router}
        auth={signedInAuth()}
        apiUrl="https://api.test"
        fetch={apiStub(studio.routes).fetch}
        now={testNow}
      />,
    );
    expect(await screen.findByRole("dialog", { name: "כרטיס כניסה" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "כרטיס כניסה" })).not.toBeInTheDocument());
    expect(router.state.location.search).toBe("");
  });

  it("lists the chosen day's classes that have not ended, and says why a day is empty", async () => {
    renderAt("/");
    const week = await screen.findByRole("group", { name: "ימי השבוע" });
    expect(within(week).getAllByRole("button")).toHaveLength(7);
    expect(within(week).getByRole("button", { name: /13 באוקטובר, היום/ })).toHaveAttribute("aria-pressed", "true");
    // Label in Name (WCAG 2.5.3): the name opens with what the button shows, so voice control finds it.
    expect(within(week).getByRole("button", { name: /^ג׳ 13, יום שלישי, 13 באוקטובר/ })).toBeInTheDocument();
    const me = screen.getByRole("link", { name: /הפרופיל שלי$/ });
    expect(me.getAttribute("aria-label")).toContain(me.textContent);

    const thisWeek = screen.getByRole("region", { name: "השבוע שלך" });
    expect(within(thisWeek).getByRole("link", { name: "לכל המערכת" })).toHaveAttribute("href", "/book");
    const classes = within(thisWeek).getByRole("region", { name: "השיעורים של היום" });
    await waitFor(() => expect(within(classes).getAllByRole("listitem")).toHaveLength(4));
    expect(classes).toHaveTextContent("4 שיעורים");
    expect(within(classes).getByRole("link", { name: /פילאטיס מכשירים/ })).toHaveTextContent("נרשמת");
    expect(within(classes).getByRole("link", { name: /יין יוגה ונשימה/ })).toHaveTextContent("מלא");

    await userEvent.click(within(week).getByRole("button", { name: /17 באוקטובר/ }));
    expect(screen.getByRole("region", { name: "השיעורים של יום שבת" })).toHaveTextContent("אין שיעורים בשבת");

    await userEvent.click(within(week).getByRole("button", { name: /12 באוקטובר/ }));
    expect(screen.getByText("היום הזה כבר עבר")).toBeInTheDocument();
  });

  it("says when my bookings could not be read, and retries", async () => {
    const studio = createStudio();
    const bookings = Object.keys(studio.routes).find((key) => key.endsWith("/me/bookings"))!;
    const read = studio.routes[bookings] as (request: Request) => Response;
    let fail = true;
    studio.routes[bookings] = (request: Request) => (fail ? problem(400, "http.400") : read(request));
    render(
      <App
        router={createMemoryRouter(routes, { initialEntries: ["/"] })}
        auth={signedInAuth()}
        apiUrl="https://api.test"
        fetch={apiStub(studio.routes).fetch}

        now={testNow}
      />,
    );
    const next = await screen.findByRole("region", { name: "השיעור הבא שלך" });
    expect(await within(next).findByText("לא הצלחנו לטעון את ההזמנות שלך")).toBeInTheDocument();
    expect(screen.queryByText("אין לך שיעור קרוב")).not.toBeInTheDocument();
    fail = false;
    await userEvent.click(within(next).getByRole("button", { name: "נסו שוב" }));
    expect(await screen.findByRole("region", { name: "פילאטיס מכשירים" })).toHaveTextContent("היום 13:00");
  });

  it("marks the current page in the tab bar", async () => {
    renderAt("/");
    const nav = await screen.findByRole("navigation", { name: "ניווט" });
    expect(within(nav).getByRole("link", { name: "בית" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "הזמנות" })).not.toHaveAttribute("aria-current");
    expect(within(nav).getByRole("link", { name: "הרשמה לשיעור" })).toHaveAttribute("href", "/book");
  });

  it("reads the home in one call when the API has /me/home (board #511, O5)", async () => {
    const studio = createStudio();
    const base = `/api/v1/organizations/${organizationId}`;
    const read = apiStub(studio.routes).fetch;
    const get = async (path: string) => (await read(new Request(`https://api.test${base}${path}`))).json();
    studio.routes[`GET ${base}/me/home`] = {
      studio: await get(""),
      upcomingBookings: (await get("/me/bookings?scope=upcoming&limit=100")).items,
      week: {
        from: "2026-10-11",
        to: "2026-10-17",
        sessions: (await get("/sessions?from=2026-10-11&to=2026-10-17")).items,
      },
      progress: await get("/me/progress"),
      passes: (await get("/me/passes")).items,
      profile: { id: "person-home", avatarUrl: null, consents: [] },
      notifications: await get("/me/notifications?limit=30"),
      instructors: [],
    };
    const api = apiStub(studio.routes);
    render(
      <App
        router={createMemoryRouter(routes, { initialEntries: ["/"] })}
        auth={signedInAuth()}
        apiUrl="https://api.test"
        fetch={api.fetch}
        now={testNow}
      />,
    );

    expect(await screen.findByRole("region", { name: "פילאטיס מכשירים" })).toHaveTextContent("היום 13:00");
    const classes = screen.getByRole("region", { name: "השיעורים של היום" });
    await waitFor(() => expect(within(classes).getAllByRole("listitem")).toHaveLength(4));
    const paths = api.requests.map((request) => new URL(request.url).pathname.replace(base, ""));
    expect(paths.filter((path) => path === "/me/home")).toHaveLength(1);
    for (const part of [
      "/me/bookings",
      "/sessions",
      "/me/progress",
      "/me/passes",
      "/me/profile",
      "/me/notifications",
    ]) {
      expect(paths).not.toContain(part);
    }
    expect(paths).not.toContain("/instructors");
  });

  it("falls back to the separate reads when the API has no /me/home yet", async () => {
    const { api } = renderAt("/");
    expect(await screen.findByRole("region", { name: "פילאטיס מכשירים" })).toHaveTextContent("היום 13:00");
    const paths = api.requests.map((request) => new URL(request.url).pathname);
    expect(paths.some((path) => path.endsWith("/me/home"))).toBe(true);
    expect(paths.some((path) => path.endsWith("/me/bookings"))).toBe(true);
  });
});

describe("the studio's time zone", () => {
  const base = `/api/v1/organizations/${organizationId}`;

  it("comes from the session, so only the profile reads the studio record, for its contact (board #530, O1)", async () => {
    const studio = createStudio();
    const membership = sampleMe.memberships[0]!;
    studio.routes["POST /api/v1/session"] = {
      ...sampleMe,
      memberships: [{ ...membership, organization: { ...membership.organization, timeZone: "Asia/Jerusalem" } }],
    };
    studio.routes[`GET ${base}`] = problem(500, "http.500");
    const api = apiStub(studio.routes);
    const router = createMemoryRouter(routes, { initialEntries: ["/book"] });
    render(<App router={router} auth={signedInAuth()} apiUrl="https://api.test" fetch={api.fetch} now={testNow} />);

    expect(await screen.findByText("פילאטיס מכשירים")).toBeInTheDocument();
    const reads = () => api.requests.map((request) => new URL(request.url).pathname);
    for (const path of ["/", "/bookings"]) await act(() => router.navigate(path));
    await waitFor(() => expect(reads().some((path) => path.endsWith("/me/passes"))).toBe(true));
    expect(reads()).not.toContain(base);
    await act(() => router.navigate("/profile"));
    await waitFor(() => expect(reads()).toContain(base));
  });

  it("reads the studio record when an older API leaves it out of the session", async () => {
    const { api } = renderAt("/book");
    expect(await screen.findByText("פילאטיס מכשירים")).toBeInTheDocument();
    expect(api.requests.map((request) => new URL(request.url).pathname)).toContain(base);
  });
});

describe("booking a class", () => {
  it("books through the sheet: the pass it uses, the free-cancel time, the entries left", async () => {
    const { api, studio } = renderAt("/book");
    expect(await screen.findByRole("heading", { level: 1, name: "מערכת שיעורים" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /13 באוקטובר, היום/ })).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(await screen.findByRole("button", { name: "הרשמה לשיעור יוגה בהריון ב-19:00" }));
    const sheet = screen.getByRole("dialog", { name: "הרשמה לשיעור יוגה בהריון" });
    expect(sheet).toHaveTextContent("היום · 19:00 · 60 דק׳");
    expect(sheet).toHaveTextContent("עם נועה");
    expect(sheet).toHaveTextContent("החדר הקטן");
    expect(sheet).toHaveTextContent("כרטיסיית 10: תנוצל כניסה אחת. אחרי ההרשמה יישארו 6 כניסות.");
    expect(sheet).toHaveTextContent("ביטול חינם עד היום 13:00.");

    await userEvent.click(within(sheet).getByRole("button", { name: "אישור ההרשמה" }));
    expect(await findToast("נרשמת לשיעור. כרטיסיית 10: נשארו 6 כניסות.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const posted = api.requests.filter((request) => request.method === "POST" && request.url.endsWith("/bookings"));
    expect(posted.map((request) => new URL(request.url).pathname)).toEqual([
      expect.stringContaining(`/sessions/${sessionIds.prenatal}/bookings`),
    ]);
    expect(studio.passes[0]!.entriesLeft).toBe(6);

    const list = screen.getByRole("list", { name: "שיעורים, היום" });
    const link = within(list).getByRole("link", { name: /יוגה בהריון/ });
    expect(link).toHaveFocus();
    const row = link.closest("li")!;
    await waitFor(() => expect(within(row).getByText("נרשמת")).toHaveClass("tp-chip--success"));
  });

  it("confirms a timetable booking in a room with a map, naming the spot the server chose (#640)", async () => {
    const { studio } = renderAt("/book");
    // The room has spots and the member chose none: the server assigns one and returns it on the booking.
    const route = `POST /api/v1/organizations/${organizationId}/sessions/${sessionIds.prenatal}/bookings`;
    const book = studio.routes[route] as (request: Request) => Promise<Response> | Response;
    studio.routes[route] = async (request: Request) => {
      const booking = (await (await book(request)).json()) as Record<string, unknown>;
      return Response.json(
        { ...booking, spot: { id: "0199e5a1-0000-7000-8000-000000000606", label: "6" } },
        { status: 201 },
      );
    };

    await userEvent.click(await screen.findByRole("button", { name: "הרשמה לשיעור יוגה בהריון ב-19:00" }));
    const sheet = screen.getByRole("dialog", { name: "הרשמה לשיעור יוגה בהריון" });
    await userEvent.click(within(sheet).getByRole("button", { name: "אישור ההרשמה" }));

    expect(await findToast("נרשמת לשיעור. מכשיר 6 שמור לך. כרטיסיית 10: נשארו 6 כניסות.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a closed day as closed, in place of its cancelled classes (docs/44)", async () => {
    const { studio } = renderAt("/book?day=2026-10-14");
    const base = `/api/v1/organizations/${organizationId}`;
    const sessions = studio.routes[`GET ${base}/sessions`] as (request: Request) => Response;
    studio.routes[`GET ${base}/sessions`] = async (request: Request) => {
      const list = (await sessions(request).json()) as { items: { localDate: string; status: string }[] };
      return Response.json({
        items: list.items.map((item) => (item.localDate === "2026-10-14" ? { ...item, status: "cancelled" } : item)),
      });
    };
    studio.routes[`GET ${base}/closures`] = {
      items: [
        {
          id: "0199e5a1-0000-7000-8000-000000000950",
          startsOn: "2026-10-14",
          endsOn: "2026-10-15",
          title: "סוכות",
          summary: null,
        },
      ],
    };

    expect(await screen.findByText("סוכות", { selector: "bdi" })).toBeInTheDocument();
    expect(screen.getByText(/הסטודיו סגור ·/)).toBeInTheDocument();
    expect(screen.getByText("מ־14.10 עד 15.10, כולל.")).toBeInTheDocument();
    expect(screen.queryByText("השיעור בוטל")).not.toBeInTheDocument();
  });

  it("writes the years of a closure over the new year", async () => {
    const { studio } = renderAt("/book?day=2026-10-14");
    studio.routes[`GET /api/v1/organizations/${organizationId}/closures`] = {
      items: [
        {
          id: "0199e5a1-0000-7000-8000-000000000951",
          startsOn: "2026-10-14",
          endsOn: "2027-01-02",
          title: "שיפוץ",
          summary: null,
        },
      ],
    };
    expect(await screen.findByText("מ־14.10.2026 עד 02.01.2027, כולל.", { exact: false })).toBeInTheDocument();
  });

  it("warns in the sheet when booking now is already past the free-cancel time", async () => {
    renderAt("/book");
    await userEvent.click(await screen.findByRole("button", { name: "הרשמה לשיעור פילאטיס מזרן ב-17:30" }));
    expect(screen.getByRole("dialog", { name: "הרשמה לשיעור פילאטיס מזרן" })).toHaveTextContent(
      "עבר זמן הביטול החינמי: אם תבטלו, הכניסה לא תחזור.",
    );
  });

  it("says the membership is frozen, and until when, instead of offering to book", async () => {
    renderAt("/book", { frozenUntil: "2026-10-20" });
    await userEvent.click(await screen.findByRole("button", { name: "הרשמה לשיעור יוגה בהריון ב-19:00" }));
    const sheet = screen.getByRole("dialog", { name: "הרשמה לשיעור יוגה בהריון" });
    expect(within(sheet).getByRole("status")).toHaveTextContent(
      "המנוי שלך מוקפא עד 20.10.2026, ולכן אי אפשר להירשם לשיעור הזה.",
    );
    expect(within(sheet).queryByRole("button", { name: "אישור ההרשמה" })).not.toBeInTheDocument();
  });

  it("says clearly when there is no valid pass, and does not offer to book", async () => {
    const { api } = renderAt("/book", { passes: [{ ...card, entriesUsed: 10, entriesLeft: 0 }] });
    await userEvent.click(await screen.findByRole("button", { name: "הרשמה לשיעור יוגה בהריון ב-19:00" }));
    const sheet = screen.getByRole("dialog", { name: "הרשמה לשיעור יוגה בהריון" });
    expect(within(sheet).getByRole("status")).toHaveTextContent("אין כרטיסייה בתוקף, פנו לסטודיו.");
    expect(within(sheet).queryByRole("button", { name: "אישור ההרשמה" })).not.toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole("button", { name: "סגירה" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.requests.some((request) => request.method === "POST" && request.url.endsWith("/bookings"))).toBe(false);
  });

  it("keeps the sheet open and explains the server's refusal in Hebrew", async () => {
    const { studio } = renderAt("/book");
    await userEvent.click(await screen.findByRole("button", { name: "הרשמה לשיעור יוגה בהריון ב-19:00" }));
    // The card ran out on another device after the timetable loaded.
    studio.passes[0]!.entriesLeft = 0;
    await userEvent.click(screen.getByRole("button", { name: "אישור ההרשמה" }));
    const sheet = screen.getByRole("dialog", { name: "הרשמה לשיעור יוגה בהריון" });
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "אין כרטיסייה או מנוי בתוקף לשיעור הזה. אם המנוי מוקפא, אי אפשר להירשם בימי ההקפאה. פנו לסטודיו.",
    );

    await userEvent.click(within(sheet).getByRole("button", { name: "סגירה" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "הרשמה לשיעור יוגה בהריון ב-19:00" }));
    expect(within(screen.getByRole("dialog")).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("moves a week ahead up to the booking horizon, filters by kind and opens on a linked day", async () => {
    renderAt("/book?day=2026-10-14");
    expect(await screen.findByRole("button", { name: /14 באוקטובר/ })).toHaveAttribute("aria-pressed", "true");
    const tomorrow = await screen.findByRole("list", { name: "שיעורים, מחר" });
    expect(
      within(tomorrow)
        .getByRole("link", { name: /ויניאסה יוגה/ })
        .closest("li"),
    ).toHaveTextContent("נרשמת");

    expect(screen.getByRole("button", { name: "השבוע הקודם" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "השבוע הבא" }));
    expect(screen.getByRole("button", { name: /20 באוקטובר/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "השבוע הבא" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: /21 באוקטובר/ }));
    expect(await screen.findByRole("button", { name: "הרשמה לשיעור פילאטיס מזרן ב-18:00" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "השבוע הקודם" }));
    await userEvent.click(screen.getByRole("button", { name: /13 באוקטובר/ }));
    await userEvent.click(await screen.findByRole("button", { name: "יוגה" }));
    expect(titles(await screen.findByRole("list", { name: "שיעורים, היום" }))).toEqual([
      "יוגה בהריון",
      "יין יוגה ונשימה",
    ]);
  });
});

describe("a class and cancelling", () => {
  it("cancels inside the free window: the entry comes back", async () => {
    const { studio } = renderAt(`/classes/${sessionIds.vinyasa}`);
    expect(await screen.findByRole("heading", { level: 1, name: "ויניאסה יוגה" })).toBeInTheDocument();
    expect(screen.getByText("מחר 14.10 · 07:00 עד 08:00")).toBeInTheDocument();
    expect(screen.getByText("נרשמת")).toHaveClass("tp-chip--success");
    expect(screen.getByRole("region", { name: "פרטי השיעור" })).toHaveTextContent("ביטול חינם עד מחר 01:00");

    await userEvent.click(screen.getByRole("button", { name: "ביטול הרשמה" }));
    const dialog = screen.getByRole("dialog", { name: "לבטל את ההרשמה?" });
    expect(dialog).toHaveAccessibleDescription(
      "עדיין בזמן הביטול החינמי (עד מחר 01:00), כך שהכניסה תחזור אליך. המקום יעבור למי שממתין.",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "ביטול ההרשמה" }));

    expect(await screen.findByText("ההרשמה בוטלה בזמן, והכניסה חזרה אליך.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "ויניאסה יוגה" })).toHaveFocus();
    expect(studio.passes[0]!.entriesLeft).toBe(8);
    expect(await screen.findByRole("button", { name: "הרשמה לשיעור" })).toBeInTheDocument();
  });

  it("warns before a late cancel and says the entry was used", async () => {
    const { studio } = renderAt(`/classes/${sessionIds.reformer}`);
    expect(await screen.findByRole("region", { name: "פרטי השיעור" })).toHaveTextContent(
      "עבר זמן הביטול החינמי: ביטול עכשיו לא יחזיר את הכניסה",
    );

    await userEvent.click(screen.getByRole("button", { name: "ביטול הרשמה" }));
    const dialog = screen.getByRole("dialog", { name: "לבטל את ההרשמה?" });
    expect(dialog).toHaveAccessibleDescription("עבר זמן הביטול החינמי (היום 07:00). אם תבטלו עכשיו, הכניסה לא תחזור.");
    await userEvent.click(within(dialog).getByRole("button", { name: "ביטול מאוחר" }));

    expect(await screen.findByText("ההרשמה בוטלה. זה ביטול מאוחר, ולכן הכניסה נוצלה.")).toBeInTheDocument();
    expect(studio.passes[0]!.entriesLeft).toBe(7);
  });

  it("adds a booked class to the calendar as an .ics file", async () => {
    const created = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tempo-test");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const saved: HTMLAnchorElement[] = [];
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(this);
    });
    const { api } = renderAt(`/classes/${sessionIds.reformer}`);
    await userEvent.click(await screen.findByRole("button", { name: "הוספה ליומן" }));
    await waitFor(() => expect(clicked).toHaveBeenCalledTimes(1));
    expect(saved[0]!.download).toBe("tempo-2026-10-13.ics");
    expect(saved[0]!.href).toBe("blob:tempo-test");
    expect(await (created.mock.calls[0]![0] as Blob).text()).toContain(`UID:${bookingIdOf(sessionIds.reformer)}@tempo`);
    expect(api.requests.some((request) => request.url.endsWith("/calendar.ics"))).toBe(true);
    vi.restoreAllMocks();
  });

  it("keeps the booking when the member changes their mind", async () => {
    const { api } = renderAt(`/classes/${sessionIds.reformer}`);
    await userEvent.click(await screen.findByRole("button", { name: "ביטול הרשמה" }));
    await userEvent.click(screen.getByRole("button", { name: "השארת ההרשמה" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.requests.some((request) => request.url.endsWith("/cancel"))).toBe(false);
  });

  it("books from the class screen", async () => {
    renderAt(`/classes/${sessionIds.prenatal}`);
    await userEvent.click(await screen.findByRole("button", { name: "הרשמה לשיעור" }));
    const sheet = screen.getByRole("dialog", { name: "הרשמה לשיעור יוגה בהריון" });
    await userEvent.click(within(sheet).getByRole("button", { name: "אישור ההרשמה" }));

    // Board ח: the place is held, in one line, with what comes next.
    const done = await screen.findByRole("dialog", { name: "שמרנו לך מקום, נגה" });
    expect(done).toHaveTextContent("יוגה בהריון, היום בשעה 19:00, החדר הקטן.");
    // What the pass gave is said in the dialog; no toast covers it on a phone.
    expect(done).toHaveTextContent("כרטיסיית 10: נשארו 6 כניסות.");
    expect(screen.queryByText(/נרשמת לשיעור/)).not.toBeInTheDocument();
    expect(within(done).getByRole("button", { name: "הוספה ליומן" })).toBeInTheDocument();
    const shared: ShareData[] = [];
    vi.stubGlobal("navigator", { ...navigator, share: async (data: ShareData) => void shared.push(data) });
    await userEvent.click(within(done).getByRole("button", { name: "שליחה לחברה" }));
    expect(shared).toEqual([
      {
        text: "בואי איתי ליוגה בהריון, היום ב-19:00",
        url: `${window.location.origin}/s/neshima/c/${sessionIds.prenatal}`,
      },
    ]);
    vi.unstubAllGlobals();
    await userEvent.click(within(done).getByRole("button", { name: "סגירה" }));

    expect(await screen.findByRole("button", { name: "ביטול הרשמה" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "יוגה בהריון" })).toHaveFocus();
  });

  /** The API's card link: `showName` left out keeps the stored choice and answers it (SL-8). */
  function withCardLink(studio: ReturnType<typeof createStudio>, stored: boolean) {
    studio.routes[`POST /api/v1/organizations/${organizationId}/me/share-link`] = async (request: Request) => {
      const body = (await request.clone().json()) as { showName?: boolean };
      if (body.showName !== undefined) stored = body.showName;
      return Response.json({
        showName: stored,
        url: `https://members.test/s/studio/c/${sessionIds.prenatal}?src=${stored ? "named001" : "plain001"}`,
      });
    };
  }

  it("shares the class with her first name on, and sends showName false when she turns it off (SL-8)", async () => {
    const { api, studio } = renderAt(`/classes/${sessionIds.prenatal}`);
    withCardLink(studio, true);
    await userEvent.click(await screen.findByRole("button", { name: "הרשמה לשיעור" }));
    await userEvent.click(screen.getByRole("button", { name: "אישור ההרשמה" }));
    const done = await screen.findByRole("dialog", { name: "שמרנו לך מקום, נגה" });
    const toggle = within(done).getByRole("switch", { name: "להציג את השם שלי" });
    expect(toggle).toBeChecked();
    const share = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, share });
    const shares = () =>
      api.requests.flatMap((request, index) =>
        request.method === "POST" && request.url.endsWith("/me/share-link") ? [api.bodies[index]] : [],
      );
    // The link is made when the dialog opens, so the tap goes straight to the share sheet.
    await waitFor(() => expect(shares()).toHaveLength(1));
    // Opening sends no choice, so it never changes hers.
    expect(shares()[0]).toEqual({ channel: "member_card", sessionId: sessionIds.prenatal });
    await waitFor(() => expect(within(done).getByRole("button", { name: "שליחה לחברה" })).toBeEnabled());
    await act(async () => within(done).getByRole("button", { name: "שליחה לחברה" }).click());
    expect(share).toHaveBeenLastCalledWith(expect.objectContaining({ url: expect.stringContaining("src=named001") }));

    await userEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    await waitFor(() => expect(shares()).toHaveLength(2));
    expect(shares()[1]).toEqual({ channel: "member_card", sessionId: sessionIds.prenatal, showName: false });
    await waitFor(async () => {
      within(done).getByRole("button", { name: "שליחה לחברה" }).click();
      expect(share).toHaveBeenLastCalledWith(expect.objectContaining({ url: expect.stringContaining("src=plain001") }));
    });
    vi.unstubAllGlobals();
  });

  it("shares the אני בפנים picture with her own link, and never draws her name (M-5, C-1)", async () => {
    const drawn: string[] = [];
    const { ctx, texts } = recordingContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => ctx as unknown as ReturnType<HTMLCanvasElement["getContext"]>,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (done: BlobCallback) {
      drawn.push(...texts);
      done(new Blob(["png"], { type: "image/png" }));
    });
    const { studio } = renderAt(`/classes/${sessionIds.prenatal}`);
    withCardLink(studio, true);
    studio.routes["GET /api/v1/public/studios/neshima/brand"] = () =>
      Response.json({
        slug: "neshima",
        appName: "נשימה",
        accentId: "sage",
        logoUrl: null,
        instagramHandle: "neshima.studio",
      });
    await userEvent.click(await screen.findByRole("button", { name: "הרשמה לשיעור" }));
    await userEvent.click(screen.getByRole("button", { name: "אישור ההרשמה" }));
    const done = await screen.findByRole("dialog", { name: "שמרנו לך מקום, נגה" });
    const share = vi.fn(async (_data: ShareData) => undefined);
    vi.stubGlobal("navigator", { ...navigator, share, canShare: () => true });
    const button = await within(done).findByRole("button", { name: "שיתוף לסטורי" });
    await waitFor(() => expect(button).toBeEnabled());
    await waitFor(async () => {
      await act(async () => button.click());
      expect(share).toHaveBeenLastCalledWith(expect.objectContaining({ url: expect.stringContaining("src=named001") }));
    });
    const sent = share.mock.lastCall![0];
    expect(sent.files?.[0]?.type).toBe("image/png");
    expect(drawn).toContain("אני בפנים");
    expect(drawn).toContain("יוגה בהריון");
    expect(drawn).toContain("@neshima.studio");
    expect(drawn.some((text) => text.includes("נגה"))).toBe(false);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("saves the picture where the browser cannot share a file, and says so on the button", async () => {
    const { ctx } = recordingContext();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () => ctx as unknown as ReturnType<HTMLCanvasElement["getContext"]>,
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done: BlobCallback) =>
      done(new Blob(["png"], { type: "image/png" })),
    );
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:card");
    renderAt(`/classes/${sessionIds.prenatal}`);
    await userEvent.click(await screen.findByRole("button", { name: "הרשמה לשיעור" }));
    await userEvent.click(screen.getByRole("button", { name: "אישור ההרשמה" }));
    const done = await screen.findByRole("dialog", { name: "שמרנו לך מקום, נגה" });
    vi.stubGlobal("navigator", { ...navigator, canShare: undefined });
    const button = await within(done).findByRole("button", { name: "שיתוף לסטורי" });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    expect(await within(done).findByRole("button", { name: "התמונה נשמרה" })).toBeInTheDocument();
    expect(createObjectURL).toHaveBeenCalled();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("offers no picture where the browser cannot draw", async () => {
    renderAt(`/classes/${sessionIds.prenatal}`);
    await userEvent.click(await screen.findByRole("button", { name: "הרשמה לשיעור" }));
    await userEvent.click(screen.getByRole("button", { name: "אישור ההרשמה" }));
    const done = await screen.findByRole("dialog", { name: "שמרנו לך מקום, נגה" });
    await waitFor(() => expect(within(done).queryByRole("button", { name: "שיתוף לסטורי" })).toBeNull());
    expect(within(done).getByRole("button", { name: "שליחה לחברה" })).toBeInTheDocument();
  });

  it("keeps her name off when she turned it off before: opening the dialog does not turn it on (SL-8)", async () => {
    const { api, studio } = renderAt(`/classes/${sessionIds.prenatal}`);
    withCardLink(studio, false);
    await userEvent.click(await screen.findByRole("button", { name: "הרשמה לשיעור" }));
    await userEvent.click(screen.getByRole("button", { name: "אישור ההרשמה" }));
    const done = await screen.findByRole("dialog", { name: "שמרנו לך מקום, נגה" });
    const toggle = within(done).getByRole("switch", { name: "להציג את השם שלי" });
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(toggle).toBeEnabled();
    const sent = api.requests.flatMap((request, index) =>
      request.method === "POST" && request.url.endsWith("/me/share-link") ? [api.bodies[index]] : [],
    );
    expect(sent).toEqual([{ channel: "member_card", sessionId: sessionIds.prenatal }]);
  });

  it("opens the share sheet in the tap itself, with the plain class address while her link is on its way", async () => {
    const { studio } = renderAt(`/classes/${sessionIds.prenatal}`);
    // The link never comes back: the tap must not wait on it.
    studio.routes[`POST /api/v1/organizations/${organizationId}/me/share-link`] = () => new Promise<Response>(() => {});
    await userEvent.click(await screen.findByRole("button", { name: "הרשמה לשיעור" }));
    await userEvent.click(screen.getByRole("button", { name: "אישור ההרשמה" }));
    const done = await screen.findByRole("dialog", { name: "שמרנו לך מקום, נגה" });
    const share = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, share });
    within(done).getByRole("button", { name: "שליחה לחברה" }).click();
    // Same task as the click: no await ran before navigator.share.
    expect(share).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({ url: `${window.location.origin}/s/neshima/c/${sessionIds.prenatal}` }),
    );
    vi.unstubAllGlobals();
  });

  it("says the link was copied on the share button itself, not in a toast over the dialog", async () => {
    renderAt(`/classes/${sessionIds.prenatal}`);
    await userEvent.click(await screen.findByRole("button", { name: "הרשמה לשיעור" }));
    await userEvent.click(screen.getByRole("button", { name: "אישור ההרשמה" }));
    const done = await screen.findByRole("dialog", { name: "שמרנו לך מקום, נגה" });
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, share: undefined, clipboard: { writeText } });
    await userEvent.click(within(done).getByRole("button", { name: "שליחה לחברה" }));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(await within(done).findByRole("button", { name: "הקישור הועתק" })).toBeInTheDocument();
    // Said once, on the button: a toast would sit over the dialog's buttons on a 360 px phone.
    expect(screen.getAllByText("הקישור הועתק")).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it("says when a class does not exist", async () => {
    renderAt("/classes/0199e5a1-0000-7000-8000-000000000399");
    expect(await screen.findByText("השיעור לא נמצא")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "למערכת השיעורים" })).toHaveAttribute("href", "/book");
  });
});

describe("my bookings", () => {
  it("lists upcoming bookings soonest first, each linked to its class", async () => {
    renderAt("/bookings");
    expect(await screen.findByRole("tab", { name: "קרובים · 2" })).toHaveAttribute("aria-selected", "true");

    const list = screen.getByRole("list", { name: "הזמנות קרובות" });
    expect(titles(list)).toEqual(["פילאטיס מכשירים", "ויניאסה יוגה"]);
    const items = within(list).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("היום · דנה אלון · חדר המכשירים");
    expect(within(items[1]!).getByRole("link")).toHaveAttribute("href", `/classes/${sessionIds.vinyasa}`);
  });

  it("shows past classes with what happened to the entry", async () => {
    renderAt("/bookings", { past: pastBookings() });
    await userEvent.click(await screen.findByRole("tab", { name: "היסטוריה" }));
    const table = await screen.findByRole("table", { name: "שיעורים קודמים" });
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(within(table).getByRole("row", { name: /13.10/ })).toHaveTextContent("הגעת");
    expect(within(table).getByRole("row", { name: /12.10/ })).toHaveTextContent("בוטל באיחור · הכניסה נוצלה");
    expect(within(table).getByRole("row", { name: /08.10/ })).toHaveTextContent("השיעור בוטל");
  });

  it("says when the studio moved a booking to another class", async () => {
    const past = pastBookings();
    past[2] = { ...past[2]!, cancelReason: "moved" };
    renderAt("/bookings", { past });
    await userEvent.click(await screen.findByRole("tab", { name: "היסטוריה" }));
    const table = await screen.findByRole("table", { name: "שיעורים קודמים" });
    expect(within(table).getByRole("row", { name: /08.10/ })).toHaveTextContent("הועבר לשיעור אחר");
  });

  it("says when there is no history yet", async () => {
    renderAt("/bookings");
    await userEvent.click(await screen.findByRole("tab", { name: "היסטוריה" }));
    expect(await screen.findByText("עוד אין שיעורים קודמים")).toBeInTheDocument();
  });
});

const promoted = () => [
  {
    id: "0199e5a1-0000-7000-8000-000000000a01",
    kind: "booking.promoted",
    data: { sessionId: sessionIds.vinyasa, bookingId: bookingIdOf(sessionIds.vinyasa) },
    createdAt: "2026-10-13T08:30:00Z",
    readAt: null,
  },
  // Kinds this app does not know yet are left out.
  {
    id: "0199e5a1-0000-7000-8000-000000000a02",
    kind: "billing.new_thing",
    data: {},
    createdAt: "2026-10-13T08:20:00Z",
    readAt: null,
  },
  {
    id: "0199e5a1-0000-7000-8000-000000000a03",
    kind: "waitlist.expired",
    data: { sessionId: sessionIds.morning, bookingId: bookingIdOf(sessionIds.morning) },
    createdAt: "2026-10-13T05:00:00Z",
    readAt: "2026-10-13T06:00:00Z",
  },
];

describe("the waitlist", () => {
  it("joins the waitlist of a full class without using an entry, and shows the place in line", async () => {
    const { studio } = renderAt("/book");
    await userEvent.click(await screen.findByRole("button", { name: "להמתנה לשיעור יין יוגה ונשימה ב-20:15" }));
    const sheet = screen.getByRole("dialog", { name: "רשימת ההמתנה לשיעור יין יוגה ונשימה" });
    expect(sheet).toHaveTextContent("כרטיסיית 10: בהמתנה לא נוצלת כניסה. אם יתפנה מקום, תנוצל כניסה אחת.");
    expect(sheet).toHaveTextContent("השיעור מלא. ממתין אחד לפניך.");

    await userEvent.click(within(sheet).getByRole("button", { name: "הצטרפות לרשימת ההמתנה" }));
    expect(
      await screen.findByText("נכנסת לרשימת ההמתנה, במקום 2 בהמתנה. אם יתפנה מקום נרשום אותך ונודיע לך."),
    ).toBeInTheDocument();
    const row = screen.getByRole("link", { name: /יין יוגה ונשימה/ }).closest("li")!;
    await waitFor(() => expect(within(row).getByText("במקום 2 בהמתנה")).toHaveClass("tp-chip--warning"));
    expect(studio.passes[0]!.entriesLeft).toBe(7);
  });

  it("does not offer the waitlist when the studio has it off", async () => {
    renderAt(`/classes/${sessionIds.yin}`, { policy: { waitlistEnabled: false } });
    expect(await screen.findByRole("region", { name: "מקומות" })).toHaveTextContent(
      "14 מתוך 14 רשומים · מלא · 1 בהמתנה · רשימת ההמתנה סגורה",
    );
    expect(screen.queryByRole("button", { name: "הצטרפות לרשימת ההמתנה" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "לשיעורים אחרים" })).toHaveAttribute("href", "/book?day=2026-10-13");
  });

  it("waits from the class screen, says until when a place can open, and leaves the waitlist", async () => {
    const { api } = renderAt(`/classes/${sessionIds.yin}`);
    await userEvent.click(await screen.findByRole("button", { name: "הצטרפות לרשימת ההמתנה" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "הצטרפות לרשימת ההמתנה" }));

    expect(
      await screen.findByText(
        "במקום 2 בהמתנה. אם יתפנה מקום עד היום 18:15, נרשום אותך אוטומטית, תנוצל כניסה ונודיע לך כאן.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("במקום 2 בהמתנה", { selector: ".tp-chip" })).toHaveClass("tp-chip--warning");

    await userEvent.click(screen.getByRole("button", { name: "יציאה מרשימת ההמתנה" }));
    const dialog = screen.getByRole("dialog", { name: "לצאת מרשימת ההמתנה?" });
    expect(dialog).toHaveAccessibleDescription(
      "המקום שלך בתור יעבור למי שאחריך. בהמתנה לא נוצלה כניסה, אז אין מה להחזיר.",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "יציאה מההמתנה" }));
    expect(await screen.findByText("יצאת מרשימת ההמתנה.")).toBeInTheDocument();
    expect(
      api.requests.some((request) => request.url.endsWith(`/bookings/${bookingIdOf(sessionIds.yin)}/cancel`)),
    ).toBe(true);
  });

  it("lists a waitlist place in my bookings with a note on automatic promotion", async () => {
    renderAt(`/classes/${sessionIds.yin}`);
    await userEvent.click(await screen.findByRole("button", { name: "הצטרפות לרשימת ההמתנה" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "הצטרפות לרשימת ההמתנה" }));
    await screen.findByRole("button", { name: "יציאה מרשימת ההמתנה" });

    const nav = screen.getByRole("navigation", { name: "ניווט" });
    await userEvent.click(within(nav).getByRole("link", { name: "הזמנות" }));
    const list = await screen.findByRole("list", { name: "הזמנות קרובות" });
    expect(titles(list)).toEqual(["פילאטיס מכשירים", "יין יוגה ונשימה", "ויניאסה יוגה"]);
    expect(within(list).getAllByRole("listitem")[1]).toHaveTextContent("במקום 2 בהמתנה");
    expect(screen.getByRole("note")).toHaveTextContent("נרשום אותך אוטומטית ונשלח התראה");
  });
});

describe("promotion and the inbox", () => {
  it("tells the member on the home screen and the bell that a place opened", async () => {
    const { router } = renderAt("/", { inbox: promoted() });
    expect(await screen.findByRole("link", { name: "התראות, אחת חדשה" })).toHaveAttribute("href", "/inbox");
    // A toast, not a banner above the hero: the inbox answers after the hero is drawn, and a banner then pushed the
    // whole home down (CLS 0.107 at 360px, board #347, O5).
    const toasts = screen.getByRole("region", { name: "הודעות" });
    expect(await within(toasts).findByText(/התפנה מקום מרשימת ההמתנה, ונרשמת אוטומטית/)).toBeInTheDocument();
    expect(within(screen.getByRole("main")).queryByText(/התפנה מקום מרשימת ההמתנה/)).not.toBeInTheDocument();
    await userEvent.click(within(toasts).getByRole("button", { name: "להתראות" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/inbox"));
  });

  it("tells about a promotion once, not on every visit to the home", async () => {
    const { router } = renderAt("/", { inbox: promoted() });
    const toasts = screen.getByRole("region", { name: "הודעות" });
    await within(toasts).findByText(/התפנה מקום מרשימת ההמתנה/);
    await userEvent.click(within(toasts).getByRole("button", { name: "סגירה" }));
    await act(() => router.navigate("/profile"));
    await act(() => router.navigate("/"));
    await screen.findByRole("link", { name: "התראות, אחת חדשה" });
    expect(within(toasts).queryByText(/התפנה מקום מרשימת ההמתנה/)).not.toBeInTheDocument();
  });

  it("shows a studio's message about a class in its own words", async () => {
    renderAt("/inbox", {
      inbox: [
        {
          id: "0199e5a1-0000-7000-8000-000000000a05",
          kind: "session.message",
          data: { sessionId: sessionIds.vinyasa },
          text: "השיעור עובר לאולם הגדול",
          createdAt: "2026-10-13T08:45:00Z",
          readAt: null,
        },
      ],
    });
    const list = await screen.findByRole("list", { name: "התראות" });
    const [item] = within(list).getAllByRole("listitem");
    expect(item).toHaveTextContent("הודעה מהסטודיו על השיעור");
    expect(within(item!).getByText("השיעור עובר לאולם הגדול")).toHaveAttribute("dir", "auto");
    expect(within(item!).getByRole("link")).toHaveAttribute("href", `/classes/${sessionIds.vinyasa}`);
  });

  it("names the class from the item's own summary, without a request per item (board #511, S-1)", async () => {
    const { api } = renderAt("/inbox", {
      inbox: [
        {
          id: "0199e5a1-0000-7000-8000-000000000a08",
          kind: "reminder.class_tomorrow",
          data: { sessionId: sessionIds.vinyasa, bookingId: bookingIdOf(sessionIds.vinyasa) },
          session: {
            id: sessionIds.vinyasa,
            startsAt: "2026-10-14T15:00:00Z",
            classTypeName: "ויניאסה מהסיכום",
            localDate: "2026-10-14",
            status: "scheduled",
            roomName: null,
            instructorDisplayName: null,
          },
          createdAt: "2026-10-13T08:55:00Z",
          readAt: null,
        },
      ],
    });
    const list = await screen.findByRole("list", { name: "התראות" });
    const [item] = within(list).getAllByRole("listitem");
    expect(item).toHaveTextContent("ויניאסה מהסיכום");
    expect(item).toHaveTextContent("18:00");
    expect(api.requests.some((request) => request.url.includes(`/sessions/${sessionIds.vinyasa}`))).toBe(false);
  });

  it("still asks for the class when the item's summary comes from an API without its day", async () => {
    const { api } = renderAt("/inbox", {
      inbox: [
        {
          id: "0199e5a1-0000-7000-8000-000000000a09",
          kind: "reminder.class_tomorrow",
          data: { sessionId: sessionIds.vinyasa, bookingId: bookingIdOf(sessionIds.vinyasa) },
          // The summary before S-1: no localDate, status, room or instructor.
          session: { id: sessionIds.vinyasa, startsAt: "2026-10-14T15:00:00Z", classTypeName: "ויניאסה" } as never,
          createdAt: "2026-10-13T08:55:00Z",
          readAt: null,
        },
      ],
    });
    const list = await screen.findByRole("list", { name: "התראות" });
    await waitFor(() =>
      expect(api.requests.some((request) => request.url.includes(`/sessions/${sessionIds.vinyasa}`))).toBe(true),
    );
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("תזכורת: יש לך שיעור מחר");
  });

  it("shows reminders, linking class ones to the class", async () => {
    renderAt("/inbox", {
      inbox: [
        {
          id: "0199e5a1-0000-7000-8000-000000000a06",
          kind: "reminder.class_soon",
          data: { sessionId: sessionIds.vinyasa, bookingId: bookingIdOf(sessionIds.vinyasa) },
          createdAt: "2026-10-13T08:50:00Z",
          readAt: null,
        },
        {
          id: "0199e5a1-0000-7000-8000-000000000a07",
          kind: "reminder.entries_low",
          data: { passId: "0199e5a1-0000-7000-8000-0000000000f1" },
          createdAt: "2026-10-13T08:30:00Z",
          readAt: null,
        },
      ],
    });
    const list = await screen.findByRole("list", { name: "התראות" });
    const [classSoon, entriesLow] = within(list).getAllByRole("listitem");
    expect(classSoon).toHaveTextContent("תזכורת: השיעור מתחיל בקרוב");
    expect(within(classSoon!).getByRole("link")).toHaveAttribute("href", `/classes/${sessionIds.vinyasa}`);
    expect(entriesLow).toHaveTextContent("נשארו מעט כניסות בכרטיסייה");
    expect(within(entriesLow!).queryByRole("link")).not.toBeInTheDocument();
  });

  it("tells a member the studio froze their pass (the push points here)", async () => {
    renderAt("/inbox", {
      inbox: [
        {
          id: "0199e5a1-0000-7000-8000-000000000a08",
          kind: "pass.frozen",
          data: { passId: "0199e5a1-0000-7000-8000-0000000000f1" },
          createdAt: "2026-10-13T08:30:00Z",
          readAt: null,
        },
      ],
    });
    const list = await screen.findByRole("list", { name: "התראות" });
    const [frozen] = within(list).getAllByRole("listitem");
    expect(frozen).toHaveTextContent("הסטודיו הקפיא את המנוי שלך");
    expect(within(frozen!).queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows the studio's words when the item carries them, with values as plain text", async () => {
    renderAt("/inbox", {
      inbox: [
        {
          id: "0199e5a1-0000-7000-8000-000000000a09",
          kind: "reminder.entries_low",
          data: { passId: "0199e5a1-0000-7000-8000-0000000000f1" },
          createdAt: "2026-10-13T08:30:00Z",
          readAt: null,
          title: "נשארו 2 כניסות",
          // A filled-in value comes escaped: "\\*" is a plain star, not bold.
          body: "היי נועה\\*, **כדאי לחדש**.\n\n[לכרטיסייה](/passes) [בחוץ](javascript:alert(1))",
        },
        {
          id: "0199e5a1-0000-7000-8000-000000000a0a",
          kind: "reminder.class_soon",
          data: { sessionId: sessionIds.vinyasa, bookingId: bookingIdOf(sessionIds.vinyasa) },
          createdAt: "2026-10-13T08:20:00Z",
          readAt: null,
          title: "עוד מעט ויניאסה",
          body: "[לפרטים](/classes/x)",
        },
      ],
    });
    const list = await screen.findByRole("list", { name: "התראות" });
    const [entriesLow, classSoon] = within(list).getAllByRole("listitem");
    expect(entriesLow).toHaveTextContent("נשארו 2 כניסות");
    expect(entriesLow).toHaveTextContent("היי נועה*, כדאי לחדש.");
    expect(within(entriesLow!).getByText("כדאי לחדש", { selector: "strong" })).toBeInTheDocument();
    expect(within(entriesLow!).getByRole("link", { name: "לכרטיסייה" })).toHaveAttribute("href", "/passes");
    expect(within(entriesLow!).queryByRole("link", { name: "בחוץ" })).not.toBeInTheDocument();
    // The card is the link to the class, so the body's link stays text.
    expect(classSoon).toHaveTextContent("עוד מעט ויניאסה");
    expect(within(classSoon!).getAllByRole("link")).toHaveLength(1);
  });

  it("shows a studio announcement's subject and text", async () => {
    renderAt("/inbox", {
      inbox: [
        {
          id: "0199e5a1-0000-7000-8000-000000000a0b",
          kind: "studio.announcement",
          data: {},
          createdAt: "2026-10-13T08:30:00Z",
          readAt: null,
          title: "שיעור פתוח בשישי",
          text: "**בואו** לנסות",
        },
      ],
    });
    const list = await screen.findByRole("list", { name: "התראות" });
    const [announcement] = within(list).getAllByRole("listitem");
    expect(announcement).toHaveTextContent("שיעור פתוח בשישי");
    expect(within(announcement!).getByText("בואו", { selector: "strong" })).toBeInTheDocument();
  });

  it("tells a member who lost a place that the studio closes, in the owner's words (docs/44 section 3)", async () => {
    renderAt("/inbox", {
      inbox: [
        {
          id: "0199e5a1-0000-7000-8000-000000000a0c",
          kind: "studio.closed",
          data: {},
          createdAt: "2026-10-13T08:30:00Z",
          readAt: null,
          title: "סגורים בחג",
          text: "השיעורים בוטלו, נתראה **אחרי** החג",
        },
        {
          id: "0199e5a1-0000-7000-8000-000000000a0d",
          kind: "studio.closed",
          data: {},
          createdAt: "2026-10-13T08:20:00Z",
          readAt: null,
        },
      ],
    });
    const list = await screen.findByRole("list", { name: "התראות" });
    const [closed, wordless] = within(list).getAllByRole("listitem");
    expect(closed).toHaveTextContent("סגורים בחג");
    expect(within(closed!).getByText("אחרי", { selector: "strong" })).toBeInTheDocument();
    expect(wordless).toHaveTextContent("הסטודיו סגור, והמקום שלך בוטל");
  });

  it("tells a member the studio moved the place, linking the new class", async () => {
    renderAt("/inbox", {
      inbox: [
        {
          id: "0199e5a1-0000-7000-8000-000000000a04",
          kind: "booking.moved",
          data: { sessionId: sessionIds.vinyasa, bookingId: bookingIdOf(sessionIds.vinyasa) },
          createdAt: "2026-10-13T08:40:00Z",
          readAt: null,
        },
      ],
    });
    const list = await screen.findByRole("list", { name: "התראות" });
    const [item] = within(list).getAllByRole("listitem");
    expect(item).toHaveTextContent("הסטודיו העביר אותך לשיעור אחר");
    expect(item).toHaveTextContent("לא נוצלה כניסה נוספת");
    expect(within(item!).getByRole("link")).toHaveAttribute("href", `/classes/${sessionIds.vinyasa}`);
  });

  it("puts a day heading over each day's notices, and the card keeps only the time (board #481 sweep)", async () => {
    renderAt("/inbox", {
      inbox: [
        {
          id: "0199e5a1-0000-7000-8000-000000000a21",
          kind: "studio.announcement",
          data: {},
          title: "א",
          text: "א",
          createdAt: "2026-10-13T08:40:00Z",
          readAt: null,
        },
        {
          id: "0199e5a1-0000-7000-8000-000000000a22",
          kind: "studio.announcement",
          data: {},
          title: "ב",
          text: "ב",
          createdAt: "2026-10-13T07:00:00Z",
          readAt: null,
        },
        {
          id: "0199e5a1-0000-7000-8000-000000000a23",
          kind: "studio.announcement",
          data: {},
          title: "ג",
          text: "ג",
          createdAt: "2026-10-12T07:00:00Z",
          readAt: null,
        },
      ],
    });
    const list = await screen.findByRole("list", { name: "התראות" });
    expect(
      within(list)
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual(["היום", "אתמול"]);
    const [first, second] = within(list).getAllByRole("listitem");
    expect(within(first!).getByRole("heading")).toHaveTextContent("היום");
    expect(within(second!).queryByRole("heading")).not.toBeInTheDocument();
    expect(first).toHaveTextContent("11:40");
  });

  it("lists the notifications it knows, and opening one marks it read and shows the class", async () => {
    const { api, studio, router } = renderAt("/inbox", { inbox: promoted() });
    const list = await screen.findByRole("list", { name: "התראות" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("התפנה מקום ונרשמת");
    await waitFor(() => expect(items[0]).toHaveTextContent("ויניאסה יוגה · מחר 07:00"));
    expect(within(items[0]!).getByText("חדש")).toBeInTheDocument();
    expect(items[1]).toHaveTextContent("לא התפנה מקום");
    expect(within(items[1]!).queryByText("חדש")).not.toBeInTheDocument();

    await userEvent.click(within(items[0]!).getByRole("link"));
    expect(router.state.location.pathname).toBe(`/classes/${sessionIds.vinyasa}`);
    expect(await screen.findByText("התפנה מקום, ונרשמת אוטומטית מרשימת ההמתנה.")).toBeInTheDocument();
    await waitFor(() => expect(studio.inbox[0]!.readAt).not.toBeNull());
    expect(api.requests.some((request) => request.method === "POST" && request.url.endsWith("/read"))).toBe(true);
  });

  it("marks a promoted booking in my bookings", async () => {
    renderAt("/bookings", { inbox: promoted() });
    const list = await screen.findByRole("list", { name: "הזמנות קרובות" });
    await waitFor(() => expect(within(list).getAllByRole("listitem")[1]).toHaveTextContent("נרשמת מההמתנה"));
  });

  it("marks a notification with nothing to open read once it is shown, keeping it new for this visit", async () => {
    const { api, studio } = renderAt("/inbox", {
      inbox: [
        {
          id: "0199e5a1-0000-7000-8000-000000000a08",
          kind: "reminder.entries_low",
          data: { passId: "0199e5a1-0000-7000-8000-0000000000f1" },
          createdAt: "2026-10-13T08:30:00Z",
          readAt: null,
        },
      ],
    });
    const list = await screen.findByRole("list", { name: "התראות" });
    await waitFor(() => expect(studio.inbox[0]!.readAt).not.toBeNull());
    const posts = api.requests.filter((request) => request.method === "POST" && request.url.endsWith("/read"));
    expect(posts).toHaveLength(1);
    expect(posts[0]!.url).toContain("/notifications/0199e5a1-0000-7000-8000-000000000a08/read");
    expect(within(list).getByText("חדש")).toBeInTheDocument();
  });

  it("tries marking read once more when the API is briefly unavailable", async () => {
    const id = "0199e5a1-0000-7000-8000-000000000a09";
    const { api, studio } = renderAt("/inbox", {
      inbox: [{ id, kind: "reminder.entries_low", data: {}, createdAt: "2026-10-13T08:30:00Z", readAt: null }],
    });
    const route = `POST /api/v1/organizations/${organizationId}/me/notifications/${id}/read`;
    const markRead = studio.routes[route] as (request: Request) => Response;
    let calls = 0;
    // A throttled Lambda answers 503 the first time.
    studio.routes[route] = (request: Request) => (++calls === 1 ? problem(503, "http.503") : markRead(request));
    await waitFor(() => expect(studio.inbox[0]!.readAt).not.toBeNull(), { timeout: 3000 });
    expect(api.requests.filter((request) => request.url.endsWith(`/${id}/read`))).toHaveLength(2);
  });

  it("says when there are no notifications", async () => {
    renderAt("/inbox");
    expect(await screen.findByText("אין התראות")).toBeInTheDocument();
  });
});

describe("passes", () => {
  it("shows the entries left over the timetable, and updates them after booking", async () => {
    renderAt("/book");
    const strip = await screen.findByRole("region", { name: "הכרטיסייה שלך" });
    expect(strip).toHaveTextContent("כרטיסיית 10 · נשארו 7 כניסות");
    await userEvent.click(await screen.findByRole("button", { name: "הרשמה לשיעור יוגה בהריון ב-19:00" }));
    await userEvent.click(screen.getByRole("button", { name: "אישור ההרשמה" }));
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "הכרטיסייה שלך" })).toHaveTextContent("נשארו 6 כניסות"),
    );
  });

  it("keeps the strip's place while the passes load, so the timetable doesn't jump (board #511, O3)", async () => {
    const { studio } = renderAt("/book");
    studio.routes[`GET /api/v1/organizations/${organizationId}/me/passes`] = () => new Promise<Response>(() => {});
    expect(await screen.findByText("השבוע הקרוב")).toBeInTheDocument();
    expect(document.querySelector('.tp-skeleton[style*="height: 64px"]')).not.toBeNull();
    expect(screen.queryByRole("region", { name: "הכרטיסייה שלך" })).not.toBeInTheDocument();
  });

  it("says on the timetable when there is no valid pass", async () => {
    renderAt("/book", { passes: [] });
    expect(
      await screen.findByText("אין לך כרטיסייה או מנוי בתוקף. כדי להירשם לשיעורים, פנו לסטודיו."),
    ).toBeInTheDocument();
  });

  it("says a membership is frozen and when it resumes, and mentions an upcoming freeze", async () => {
    const membership = {
      ...card,
      product: { ...card.product, name: "מנוי חודשי", kind: "membership" as const, weeklyCap: null },
      entries: null,
      entriesUsed: 0,
      entriesLeft: null,
      endsOn: "2026-12-12",
    };
    renderAt("/profile", {
      passes: [
        {
          ...membership,
          freezes: [{ id: "0199e5a1-0000-7000-8000-000000000a01", startsOn: "2026-10-10", endsOn: "2026-10-20" }],
        },
        {
          ...membership,
          id: "0199e5a1-0000-7000-8000-000000000903",
          product: { ...membership.product, name: "מנוי בוקר" },
          freezes: [{ id: "0199e5a1-0000-7000-8000-000000000a02", startsOn: "2026-11-01", endsOn: "2026-11-14" }],
        },
      ],
    });
    const passes = await screen.findByRole("region", { name: "הכרטיסייה שלך" });
    const frozen = within(passes).getByRole("listitem", { name: "מנוי חודשי" });
    expect(frozen).toHaveTextContent("המנוי מוקפא. הוא חוזר להיות בתוקף ב־21.10.2026.");
    expect(frozen).toHaveTextContent("בתוקף עד 12.12.2026");
    const upcoming = within(passes).getByRole("listitem", { name: "מנוי בוקר" });
    expect(upcoming).toHaveTextContent("הקפאה מתוכננת: 01.11.2026 עד 14.11.2026");
    expect(upcoming).not.toHaveTextContent("המנוי מוקפא");
  });

  it("shows a membership's weekly cap and end date on the profile, and leaves out a voided pass", async () => {
    renderAt("/profile", {
      passes: [
        {
          ...card,
          product: { ...card.product, name: "מנוי חודשי", kind: "membership", weeklyCap: 3 },
          entries: null,
          entriesUsed: 0,
          entriesLeft: null,
          endsOn: "2026-11-12",
        },
        { ...card, id: "0199e5a1-0000-7000-8000-000000000902", status: "voided" },
      ],
    });
    const passes = await screen.findByRole("region", { name: "הכרטיסייה שלך" });
    expect(within(passes).getAllByRole("listitem")).toHaveLength(1);
    const membership = within(passes).getByRole("listitem", { name: "מנוי חודשי" });
    expect(membership).toHaveTextContent("עד 3 שיעורים בשבוע");
    expect(membership).toHaveTextContent("בתוקף עד 12.11.2026");
  });
});

describe("bring a friend (MO5)", () => {
  const readRoute = `GET /api/v1/organizations/${organizationId}/me/share-link`;
  const shareRoute = `POST /api/v1/organizations/${organizationId}/me/share-link`;
  /**
   * Her referral link as the API keeps it (board #530, K2): the GET answers it, null until made, with the reward; the
   * POST makes it once and reuses it, and `showName` left out keeps the stored choice (SL-8).
   */
  function withReferral(
    studio: ReturnType<typeof createStudio>,
    reward: string | null,
    { made = false, stored = true }: { made?: boolean; stored?: boolean } = {},
  ) {
    const link = () => {
      const code = stored ? "named002" : "plain002";
      return { code, channel: "referral", showName: stored, url: `https://members.test/s/neshima/?src=${code}` };
    };
    studio.routes[readRoute] = () =>
      Response.json({ link: made ? link() : null, reward: reward ? { productName: reward } : null });
    studio.routes[shareRoute] = async (request: Request) => {
      const body = (await request.clone().json()) as { showName?: boolean };
      if (body.showName !== undefined) stored = body.showName;
      made = true;
      return Response.json(link());
    };
  }
  const referrals = (api: ReturnType<typeof apiStub>) =>
    api.requests.flatMap((request, index) =>
      request.method === "POST" && request.url.endsWith("/me/share-link") ? [api.bodies[index]] : [],
    );
  const reads = (api: ReturnType<typeof apiStub>) =>
    api.requests.filter((request) => request.method === "GET" && request.url.includes("/me/share-link"));

  it("makes her link once when she has none, and says what she gets when the friend comes", async () => {
    const { api, studio } = renderAt("/profile");
    withReferral(studio, "שיעור מתנה");
    const card = await screen.findByRole("region", { name: "הביאי חברה" });
    // The product is in its own <bdi>, so the sentence is matched on its paragraph.
    expect(await within(card).findByText(/^כשחברה שהזמנת מגיעה/)).toHaveTextContent(
      /^כשחברה שהזמנת מגיעה לשיעור הראשון שלה, את מקבלת שיעור מתנה\.$/,
    );
    expect(new URL(reads(api)[0]!.url).searchParams.get("channel")).toBe("referral");
    await waitFor(() => expect(referrals(api)).toEqual([{ channel: "referral" }]));
    expect(api.requests.some((request) => request.url.includes("/links/"))).toBe(false);

    const share = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, share });
    await waitFor(() => expect(within(card).getByRole("button", { name: "שליחה לחברה" })).toBeEnabled());
    await act(async () => within(card).getByRole("button", { name: "שליחה לחברה" }).click());
    expect(share).toHaveBeenLastCalledWith({
      text: "בואי איתי לסטודיו נשימה",
      url: "https://members.test/s/neshima/?src=named002",
    });
    vi.unstubAllGlobals();
  });

  it("only reads her link when she has one: opening her profile makes nothing (board #530, O3)", async () => {
    const { api, studio } = renderAt("/profile");
    withReferral(studio, "שיעור מתנה", { made: true });
    const card = await screen.findByRole("region", { name: "הביאי חברה" });
    const send = within(card).getByRole("button", { name: "שליחה לחברה" });
    await waitFor(() => expect(send).toBeEnabled());
    expect(within(card).getByText(/^כשחברה שהזמנת מגיעה/)).toHaveTextContent(/שיעור מתנה/);

    const share = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, share });
    await act(async () => send.click());
    expect(share).toHaveBeenLastCalledWith({
      text: "בואי איתי לסטודיו נשימה",
      url: "https://members.test/s/neshima/?src=named002",
    });
    vi.unstubAllGlobals();
    expect(reads(api)).toHaveLength(1);
    expect(referrals(api)).toEqual([]);
  });

  it("copies the link, and makes it again without her name when she turns it off", async () => {
    const { api, studio } = renderAt("/profile");
    withReferral(studio, null, { made: true });
    const card = await screen.findByRole("region", { name: "הביאי חברה" });
    expect(await within(card).findByText("שלחי לחברה את הקישור שלך לסטודיו.")).toBeInTheDocument();
    expect(within(card).queryByText(/את מקבלת/)).not.toBeInTheDocument();

    const toggle = within(card).getByRole("switch", { name: "להציג את השם שלי" });
    await waitFor(() => expect(toggle).toBeEnabled());
    await userEvent.click(toggle);
    await waitFor(() => expect(referrals(api)).toEqual([{ channel: "referral", showName: false }]));
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, share: undefined, clipboard: { writeText } });
    await waitFor(async () => {
      within(card).getByRole("button", { name: "העתקת הקישור" }).click();
      expect(writeText).toHaveBeenLastCalledWith("https://members.test/s/neshima/?src=plain002");
    });
    expect(await screen.findByText("הקישור הועתק")).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("keeps her name off when she turned it off before: opening her profile does not turn it on (SL-8)", async () => {
    const { api, studio } = renderAt("/profile");
    withReferral(studio, null, { made: true, stored: false });
    const card = await screen.findByRole("region", { name: "הביאי חברה" });
    const toggle = within(card).getByRole("switch", { name: "להציג את השם שלי" });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).not.toBeChecked();
    expect(referrals(api)).toEqual([]);
  });

  it("offers a retry when the link cannot be made", async () => {
    const { studio } = renderAt("/profile");
    withReferral(studio, null);
    let fail = true;
    const make = studio.routes[shareRoute] as (request: Request) => Promise<Response>;
    studio.routes[shareRoute] = (request: Request) => (fail ? problem(400, "http.400") : make(request));
    const card = await screen.findByRole("region", { name: "הביאי חברה" });
    expect(await within(card).findByText("לא הצלחנו להכין את הקישור שלך.")).toBeInTheDocument();
    fail = false;
    await userEvent.click(within(card).getByRole("button", { name: "נסו שוב" }));
    expect(await within(card).findByRole("button", { name: "שליחה לחברה" })).toBeEnabled();
  });

  it("offers a retry when her link cannot be read, and makes nothing meanwhile", async () => {
    const { api, studio } = renderAt("/profile");
    withReferral(studio, null, { made: true });
    let fail = true;
    const read = studio.routes[readRoute] as () => Response;
    studio.routes[readRoute] = () => (fail ? problem(400, "http.400") : read());
    const card = await screen.findByRole("region", { name: "הביאי חברה" });
    expect(await within(card).findByText("לא הצלחנו להכין את הקישור שלך.")).toBeInTheDocument();
    fail = false;
    await userEvent.click(within(card).getByRole("button", { name: "נסו שוב" }));
    expect(await within(card).findByRole("button", { name: "שליחה לחברה" })).toBeEnabled();
    expect(referrals(api)).toEqual([]);
  });
});

describe("profile", () => {
  it("opens the accessibility statement from the settings (#746 O1-2)", async () => {
    renderAt("/profile");
    await userEvent.click(await screen.findByRole("button", { name: "הצהרת נגישות" }));
    const dialog = await screen.findByRole("dialog", { name: "הצהרת נגישות" });
    expect(await within(dialog).findByRole("heading", { level: 3, name: "5. נתקלת בבעיה?" })).toBeInTheDocument();
  });

  it("shows the member, the plan and the settings", async () => {
    renderAt("/profile");
    expect(await screen.findByRole("heading", { level: 1, name: "נגה רוזן" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "נגה רוזן" })).toHaveTextContent("נר");

    const passes = await screen.findByRole("region", { name: "הכרטיסייה שלך" });
    const pass = within(passes).getByRole("listitem", { name: "כרטיסיית 10" });
    expect(pass).toHaveTextContent("נשארו 7 כניסות");
    expect(pass).toHaveTextContent("בתוקף עד 31.12.2026");
    expect(within(pass).getByRole("progressbar", { name: "כניסות שנוצלו: 3 מתוך 10" })).toHaveAttribute(
      "aria-valuenow",
      "3",
    );

    expect(await screen.findByRole("switch", { name: "התראות בדחיפה" })).toBeChecked();
    expect(screen.getByRole("link", { name: /העדפות התראות/ })).toHaveAttribute("href", "/profile/notifications");
    expect(await screen.findByText("הצהרת בריאות חתומה")).toHaveClass("tp-chip--success");
  });

  it("says when the passes could not be read, and retries", async () => {
    const studio = createStudio();
    const key = Object.keys(studio.routes).find((route) => route.endsWith("/me/passes"))!;
    const read = studio.routes[key] as () => Response;
    let fail = true;
    studio.routes[key] = () => (fail ? problem(400, "http.400") : read());
    render(
      <App
        router={createMemoryRouter(routes, { initialEntries: ["/profile"] })}
        auth={signedInAuth()}
        apiUrl="https://api.test"
        fetch={apiStub(studio.routes).fetch}

        now={testNow}
      />,
    );
    const passes = await screen.findByRole("region", { name: "הכרטיסייה שלך" });
    expect(await within(passes).findByText("לא הצלחנו לטעון את הכרטיסיות")).toBeInTheDocument();
    fail = false;
    await userEvent.click(within(passes).getByRole("button", { name: "נסו שוב" }));
    expect(await within(passes).findByRole("listitem", { name: "כרטיסיית 10" })).toHaveTextContent("נשארו 7 כניסות");
  });

  it("says when an action is not built yet", async () => {
    renderAt("/profile");
    await userEvent.click(await screen.findByRole("button", { name: "קבלות ותשלומים" }));
    expect(await screen.findByText("האפשרות הזו תגיע בקרוב")).toBeInTheDocument();
  });

  it("signs out through the Hosted UI and lands on the sign-in page", async () => {
    const redirect = vi.fn();
    const { router } = renderAt("/profile", { auth: signedInAuth({ redirect }) });
    await userEvent.click(await screen.findByRole("button", { name: "התנתקות" }));
    expect(redirect).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/tempo-test\.auth\..+\/logout\?client_id=test-client&logout_uri=/),
    );
    expect(router.state.location.pathname).toBe("/login");
  });
});
