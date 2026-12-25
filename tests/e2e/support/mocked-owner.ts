import type { BrowserContext } from "@playwright/test";
import { permissionsFor } from "../../../apps/admin-web/src/test/permissions";
import { mockedMembershipId, mockedSlug, ownerAccount, serveConsole, systemRole } from "./mocked-console";
import { mockedData } from "./mocked-data";

// A used studio as its owner sees it: an answer for every read of the console.

/** Noon in Israel: the made-up day has a class starting within the hour, so Today shows its live card at any hour. */
export const now = Date.parse("2026-12-24T10:00:00Z");
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ago = (days: number) => new Date(now - days * 86_400_000).toISOString();
const list = (...items: unknown[]) => ({ items, nextBefore: null });
/** Long enough to wrap: a real studio has such a person. */
const longName = "אלכסנדרה-מרגלית בן-שושן הכהן";
const longEmail = "a.very.long.address.for.a.member@some-company.example.com";

const data = mockedData(now);
const { items: sessions } = data["/sessions"]();
const { items: passes } = data["/me/passes"]();
export const session = sessions[2]!;
export const person = {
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
const member = (n: number, role: Parameters<typeof systemRole>[0], displayName: string, email: string) => ({
  id: n === 1 ? mockedMembershipId : id(80 + n),
  userAccountId: id(90 + n),
  displayName,
  email,
  role,
  roles: [systemRole(role)],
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
  [`/people/${person.id}/passes`]: list(...passes, {
    ...passes[0]!,
    id: id(601),
    product: { id: id(611), name: "מנוי חודשי", kind: "membership", weeklyCap: 2 },
    entries: null,
    entriesLeft: null,
  }),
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
    member(4, "admin", "Gal Manager", "manager@example.com"),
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
    items: (["owner", "admin", "staff", "client"] as const).map((key) => ({
      ...systemRole(key),
      permissions: key === "client" ? [] : permissionsFor[key === "staff" ? "staff" : "owner"],
    })),
  },
  "/announcements": { recipients: 240, maxRecipients: 500, sentToday: 0, dailyLimit: 3 },
  // A room that was never mapped.
  [`/rooms/${id(400)}/layout`]: {
    roomId: id(400),
    spotSelection: false,
    rows: null,
    cols: null,
    windowSide: null,
    mirrorFront: false,
    spots: [],
    version: "0",
  },
  [`/people/${person.id}/health-declaration/answers`]: {
    declarationId: id(9),
    status: "needs_medical_approval",
    form: {
      version: 1,
      locale: "he-IL",
      questions: [{ id: "q1", text: "האם יש לך מצב רפואי שצריך אישור רופא?", yesNeedsMedicalClearance: true }],
    },
    answers: [{ questionId: "q1", answer: true }],
    signedName: longName,
    signerRole: "self",
    signedAt: ago(20),
    expiresAt: ago(-345),
    medicalApprovalOn: null,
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

/** Serves the console to that owner at `now`; the returned set lists the reads that had no made-up answer. */
export async function serveOwner(context: BrowserContext): Promise<Set<string>> {
  const owner = ownerAccount();
  const membership = owner.memberships[0]!;
  const unknown = new Set<string>();
  await serveConsole(context, async (route, url, method) => {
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
  return unknown;
}
