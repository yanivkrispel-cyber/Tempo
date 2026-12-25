import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../../support/axe";
import { faintTexts } from "../../support/contrast";
import { e2eRoot } from "../../support/env";
import { mockedMembershipId, mockedSlug, origins, ownerAccount, serveApp } from "../../support/mocked-console";
import { mockedData } from "../../support/mocked-data";
import { settle } from "../../support/screens";
import { permissionsFor } from "../../../../apps/admin-web/src/test/permissions";

// Every console screen, for an owner of a used studio, at a phone's and a laptop's width (board #708). The member
// app's screens are in member-axe.spec.ts and the pages before sign-in in visitor-axe.spec.ts.

/** Noon in Israel: the made-up day has a class starting within the hour, so Today shows its live card at any hour. */
const now = Date.parse("2026-12-24T10:00:00Z");
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ago = (days: number) => new Date(now - days * 86_400_000).toISOString();
const list = (...items: unknown[]) => ({ items, nextBefore: null });
/** Long enough to wrap: a real studio has such a person. */
const longName = "אלכסנדרה-מרגלית בן-שושן הכהן";
const longEmail = "a.very.long.address.for.a.member@some-company.example.com";

const data = mockedData(now);
const { items: sessions } = data["/sessions"]();
const { items: passes } = data["/me/passes"]();
const session = sessions[2]!;
const person = {
  ...data["/people"]().items[0]!,
  id: id(701),
  displayName: longName,
  primaryEmail: longEmail,
  primaryPhone: "+972501234567",
};
const consent = (purpose: string, channel: string, state: string, days: number) => ({
  id: id(7000 + days),
  purpose,
  channel,
  state,
  method: "self",
  textVersion: "draft",
  occurredAt: ago(days),
});
const consents = [consent("reminders", "email", "granted", 3), consent("marketing", "whatsapp", "withdrawn", 5)];
const contactPoint = (n: number, type: string, value: string) => ({
  id: id(n),
  type,
  value,
  isPrimary: true,
  verified: n === 1,
  version: "1",
});
const child = { id: id(702), displayName: "Yoav Member" };
const member = (n: number, role: string, displayName: string, email: string) => ({
  id: n === 1 ? mockedMembershipId : id(80 + n),
  userAccountId: id(90 + n),
  displayName,
  email,
  role,
  roles: [],
  personId: null,
  status: "active",
  joinedAt: ago(40),
  version: "1",
});
const words = (subject: string, body: string) => ({
  subject,
  body,
  source: "default",
  studioVersion: null,
  preview: { subject, body },
});
const rosterEntry = (n: number, more = {}) => ({
  bookingId: id(520 + n),
  person: { id: id(700 + n), displayName: n === 1 ? longName : "Noa Member" },
  status: "booked",
  waitlistPosition: null,
  toPayAtStudio: n === 2,
  passName: "כרטיסייה 10",
  entriesLeft: 6,
  healthStatus: n === 1 ? "missing" : "signed",
  bookedAt: ago(2),
  ...more,
});

const today = new Date(now).toISOString().slice(0, 10);
const suggestion = (kind: string, count: number, more = {}) => ({
  kind,
  count,
  people: [{ id: person.id, displayName: longName }],
  amountAgorot: null,
  ...more,
});
const inClass = { className: session.classType.name, startsAt: session.startsAt, sessionId: session.id };

const answers: Record<string, unknown> = {
  "/insights/sales": {
    month: today.slice(0, 7),
    timeZone: "Asia/Jerusalem",
    soFarAgorot: 1_250_000,
    previousToDateAgorot: 1_100_000,
    forecastAgorot: 2_400_000,
    passesSold: 14,
    unpricedCount: 2,
    days: [1, 2, 3, 4, 5].map((day) => ({ day: `${today.slice(0, 8)}0${day}`, cumulativeAgorot: day * 250_000 })),
  },
  "/insights/occupancy": {
    weekStart: "2026-12-20",
    timeZone: "Asia/Jerusalem",
    places: 130,
    capacity: 210,
    previousPlaces: 120,
    previousCapacity: 210,
    // From an empty part of the day to a full one: every shade the heat map has.
    cells: ["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"].flatMap((day, n) =>
      ["morning", "noon", "evening"].map((part, m) => ({
        day,
        part,
        places: Math.min(12, n * 2 + m * 2),
        capacity: 12,
        fullWithWaitlist: n === 4 && m === 2,
      })),
    ),
  },
  "/insights/suggestions": {
    items: [
      suggestion("passes_ending", 3, { amountAgorot: 180_000 }),
      suggestion("members_at_risk", 2),
      suggestion("waitlist_pressure", 4, inClass),
    ],
  },
  "/insights/activity": {
    items: ["booking.created", "booking.cancelled", "pass.granted", "health.declaration.signed"].map((kind, n) => ({
      kind,
      at: ago(n / 10),
      person: { id: person.id, displayName: n ? "Noa Member" : longName },
      className: kind.startsWith("booking") ? session.classType.name : null,
      classStartsAt: kind.startsWith("booking") ? session.startsAt : null,
      productName: kind === "pass.granted" ? "כרטיסייה 10" : null,
      priceAgorot: kind === "pass.granted" ? 60_000 : null,
    })),
  },
  "/support-contact": { contact: "support@example.com", kind: "email" },
  [`/public/studios/${mockedSlug}/manifest.webmanifest`]: { name: "Mock Studio", icons: [] },
  "/people": { items: [person, ...data["/people"]().items], nextBefore: id(701) },
  [`/people/${person.id}`]: {
    ...person,
    birthDate: "1990-04-02",
    contactPoints: [contactPoint(1, "email", longEmail), contactPoint(2, "phone", "+972501234567")],
    consents,
    relationships: [
      {
        id: id(40),
        type: "guardian",
        fromPersonId: person.id,
        toPersonId: child.id,
        otherDisplayName: child.displayName,
        createdAt: ago(20),
      },
    ],
  },
  [`/people/${person.id}/consents`]: list(...consents),
  [`/people/${person.id}/passes`]: list(...passes),
  [`/people/${person.id}/health-declaration`]: {
    status: "needs_medical_approval",
    declarationId: id(9),
    formVersion: 1,
    signerRole: "self",
    signedAt: ago(20),
    expiresAt: ago(-345),
    medicalApprovalOn: null,
  },
  [`/people/${person.id}/notes`]: list({
    id: id(60),
    body: "מעדיפה מזרן ליד הקיר.",
    author: { membershipId: mockedMembershipId, displayName: "Dana Owner" },
    createdAt: ago(4),
    updatedAt: ago(4),
    version: "1",
  }),
  [`/people/${person.id}/deliveries`]: list(
    ...["delivered", "skipped", "dead"].map((status, n) => ({
      id: id(5000 + n),
      notificationId: id(5100 + n),
      kind: "reminder.class_soon",
      channel: "push",
      status,
      reason: status === "skipped" ? "quiet_hours" : null,
      attempts: 1,
      createdAt: ago(n),
      updatedAt: ago(n),
      sentAt: ago(n),
    })),
  ),
  "/duplicate-candidates": list({
    id: id(90),
    status: "open",
    reason: "phone",
    version: "0",
    personA: person,
    personB: { ...person, ...child, hasLogin: false, membershipId: null },
    createdAt: ago(2),
  }),
  "/members": list(
    member(1, "owner", "Dana Owner", "owner@example.com"),
    member(2, "staff", longName, longEmail),
    member(3, "client", "Noa Member", "member@example.com"),
  ),
  "/invitations": list(
    ...["pending", "expired"].map((status, n) => ({
      id: id(70 + n),
      email: n ? "short@example.com" : longEmail,
      role: "staff",
      roles: [],
      status,
      expiresAt: ago(n ? 1 : -3),
      createdAt: ago(4),
      version: "1",
    })),
  ),
  "/roles": {
    items: (["owner", "admin", "staff", "client"] as const).map((key, n) => ({
      id: id(20 + n),
      key,
      displayName: ["בעלים", "מנהל", "צוות", "מתאמן"][n],
      isSystem: true,
      permissions: key === "client" ? [] : permissionsFor[key === "staff" ? "staff" : "owner"],
    })),
  },
  "/audit-events": list(
    ...["person.updated", "membership.role_changed", "organization.updated"].map((action, n) => ({
      id: id(30 + n),
      occurredAt: ago(n),
      actorType: "user",
      actorDisplayName: "Dana Owner",
      action,
      targetType: "person",
      targetId: person.id,
      data: {},
    })),
  ),
  "/notification-templates/reminder.class_soon": {
    kind: "reminder.class_soon",
    group: "reminders",
    locale: "he",
    variables: ["person.firstName", "session.classTypeName"],
    sampleValues: { "person.firstName": "נועה", "session.classTypeName": "ויניאסה" },
    channels: {
      inbox: words("השיעור מתחיל בקרוב", "היי {{person.firstName}}, {{session.classTypeName}} מתחיל בקרוב."),
      push: words("השיעור מתחיל בקרוב", "{{session.classTypeName}} מתחיל בקרוב."),
    },
    version: "7",
  },
  "/rooms": list(
    ...["חדר גדול", "חדר מכשירים"].map((name, n) => ({
      id: id(400 + n),
      name,
      defaultCapacity: 12,
      status: "active",
      version: "1",
    })),
  ),
  "/class-types": list(
    ...sessions.slice(0, 3).map(({ classType }) => ({
      ...classType,
      defaultMinutes: 55,
      description: "שיעור לכל הרמות.",
      status: "active",
      version: "1",
    })),
  ),
  "/schedule-templates": list(
    ...sessions.slice(0, 3).map(({ classType, instructor, room }, n) => ({
      id: id(450 + n),
      classTypeId: classType.id,
      classType,
      weekday: n,
      localStart: "18:00",
      minutes: 55,
      instructorMembershipId: instructor.membershipId,
      instructor,
      roomId: room.id,
      room,
      capacity: 12,
      validFrom: ago(30).slice(0, 10),
      validUntil: null,
      version: "1",
    })),
  ),
  [`/sessions/${session.id}`]: session,
  [`/sessions/${session.id}/roster`]: {
    session,
    booked: [rosterEntry(1), rosterEntry(2)],
    waitlisted: [rosterEntry(3, { status: "waitlisted", waitlistPosition: 1 })],
  },
};

const screens = [
  ["members", ""],
  ["today", "/today"],
  ["reports", "/reports"],
  ["schedule", "/schedule"],
  ["class", `/schedule/sessions/${session.id}`],
  ["weekly classes", "/weekly-classes"],
  ["class types", "/class-types"],
  ["rooms", "/rooms"],
  ["passes", "/passes"],
  ["pass import", "/passes/import"],
  ["people", "/people"],
  ["person", `/people/${person.id}`],
  ["import", "/people/import"],
  ["duplicates", "/duplicates"],
  ["invitations", "/invitations"],
  ["roles", "/roles"],
  ["audit", "/audit"],
  ["publish", "/publish"],
  ["settings", "/settings"],
  ["message template", "/settings/templates/reminder.class_soon"],
  ["help", "/help"],
  ["account security", "/account/security"],
] as const;

for (const [name, path] of screens)
  test(`console ${name}: axe finds nothing serious, every text is readable (1280, 390)`, async ({
    browser,
  }, testInfo) => {
    const owner = ownerAccount();
    const membership = owner.memberships[0]!;
    const context = await browser.newContext({ locale: "he-IL", timezoneId: "Asia/Jerusalem" });
    const unknown = new Set<string>();
    await serveApp(context, "admin-web", async (route, url, method) => {
      const key = url.replace(/^\/api\/v1(\/organizations\/[^/]+)?/, "");
      if (key === "/session")
        return route.fulfill({
          json: { ...owner, memberships: [{ ...membership, permissions: permissionsFor.owner }] },
        });
      if (key === "") return route.fulfill({ json: { ...membership.organization, version: "1", createdAt: ago(90) } });
      const known = answers[key] ?? (key in data ? data[key as keyof typeof data]() : undefined);
      if (method !== "GET" || !known) unknown.add(`${method} ${key}`);
      await route.fulfill({ json: known ?? { items: [] } });
    });
    await context.clock.setFixedTime(now);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${origins["admin-web"]}${path === "/account/security" ? "" : `/o/${mockedSlug}`}${path}`);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      await settle(page);
      await expect(page.getByText("משהו השתבש")).toHaveCount(0);
      await expect(page.getByText(/^אין לך (גישה|הרשאה)/), "the screen itself, not the no-access page").toHaveCount(0);
      if (name === "today") await expect(page.getByText("מתחיל בעוד 60 דק׳")).toBeVisible();
      await expect(page.getByRole("main")).toHaveCount(1);
      await expectNoSeriousA11yViolations(page, testInfo, `admin-web ${name} ${width}`);
      if (process.env.E2E_SCREENSHOTS) {
        await page.waitForTimeout(500);
        const file = `console-${name.replaceAll(" ", "-")}-${width}.png`;
        await page.screenshot({ path: join(e2eRoot, "test-results", "screens", file), fullPage: true });
      }
      expect
        .soft(await page.evaluate(() => document.documentElement.scrollWidth), `no sideways scroll at ${width}`)
        .toBeLessThanOrEqual(width);
      const cut = await page
        .locator(".tp-table-wrap")
        .evaluateAll((wraps) => wraps.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.ariaLabel));
      expect.soft(cut, `no table hides columns behind a sideways scroll at ${width}`).toEqual([]);
      // On a phone a row's button stands beside the row's first line: a long email must wrap before it.
      const covered = await page.locator(".tp-table--stack tr:has(> .tp-table__end)").evaluateAll((rows) =>
        rows.flatMap((row) => {
          const text = document.createRange();
          text.selectNodeContents(row.firstElementChild!);
          const controls = [...row.querySelectorAll(".tp-table__end :is(button, a)")].map((el) =>
            el.getBoundingClientRect(),
          );
          const hit = [...text.getClientRects()].some((line) =>
            controls.some(
              (button) =>
                line.left < button.right &&
                button.left < line.right &&
                line.top < button.bottom &&
                button.top < line.bottom,
            ),
          );
          return hit ? [row.firstElementChild!.textContent] : [];
        }),
      );
      expect.soft(covered, `no row's button covers its first line at ${width}`).toEqual([]);
      expect.soft(await faintTexts(page), `every text is readable at ${width}`).toEqual([]);
    }
    expect(errors, "no script error on the screen").toEqual([]);
    expect([...unknown], "every read the screen makes has a made-up answer").toEqual([]);
    await context.close();
  });
