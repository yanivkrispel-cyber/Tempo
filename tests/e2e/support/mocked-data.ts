import { mockedOrganizationId, mockedSlug } from "./mocked-console";

/**
 * Made-up answers for the screens that #684 measures (W-1): enough of each list that the screen lays out as a used
 * studio's does. Every name is made up and every address is on example.com.
 */
const minute = 60_000;
const day = 24 * 60 * minute;
const zone = "Asia/Jerusalem";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const dateIn = (at: number) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(at);

const classTypes = [
  { id: id(101), name: "פילאטיס מכשירים", category: "pilates", color: "sage" },
  { id: id(102), name: "יוגה זרימה", category: "yoga", color: "rose" },
  { id: id(103), name: "אימון כוח", category: "fitness", color: "amber" },
];
const names = ["נועה לוי", "מאיה כהן", "יעל מזרחי", "תמר פרץ", "שירה ביטון", "רוני אברהם", "ליה דהן", "עדי אוחיון"];

export function mockedData(now: number) {
  const today = dateIn(now);
  const session = (n: number, offsetMinutes: number, booked: number, myBooking = false) => {
    const startsAt = now + offsetMinutes * minute;
    const type = classTypes[n % classTypes.length]!;
    return {
      id: id(200 + n),
      templateId: null,
      localDate: dateIn(startsAt),
      startsAt: new Date(startsAt).toISOString(),
      endsAt: new Date(startsAt + 55 * minute).toISOString(),
      classType: type,
      instructor: { membershipId: id(300 + (n % 2)), displayName: n % 2 ? "Dana Owner" : "Gal Coach" },
      room: { id: id(400), name: "חדר גדול", spotSelection: false },
      capacity: 12,
      bookedCount: booked,
      waitlistCount: booked >= 12 ? 2 : 0,
      status: "scheduled",
      myBooking: myBooking
        ? {
            bookingId: id(500 + n),
            status: "booked",
            freeCancelUntil: new Date(startsAt - 12 * 60 * minute).toISOString(),
          }
        : null,
      version: "1",
    };
  };
  // Two weeks of classes, three a day, from three hours ago on.
  const sessions = Array.from({ length: 42 }, (_, n) =>
    session(n, -180 + Math.floor(n / 3) * 24 * 60 + (n % 3) * 240, (n * 5) % 13, n % 7 === 4),
  );
  const passSummary = {
    id: id(600),
    name: "כרטיסייה 10",
    kind: "punch_card",
    endsOn: dateIn(now + 60 * day),
    entriesLeft: 6,
  };
  const person = (n: number) => ({
    id: id(700 + n),
    displayName: names[n % names.length]!,
    givenName: names[n % names.length]!.split(" ")[0],
    familyName: names[n % names.length]!.split(" ")[1],
    status: "active",
    source: "join_link",
    hasLogin: true,
    membershipId: id(800 + n),
    primaryEmail: `member${n}@example.com`,
    primaryPhone: null,
    tags: n % 3 === 0 ? [{ id: id(900), name: "חדשות", color: 2 }] : [],
    createdAt: new Date(now - (30 + n) * day).toISOString(),
    version: "1",
  });
  const me = { ...person(0), displayName: "Noa Member", primaryEmail: "member@example.com" };
  const profile = { ...me, contactPoints: [], consents: [], relationships: [] };
  const booking = (n: number) => {
    const s = sessions[4 + n * 3]!;
    return {
      id: id(500 + n),
      sessionId: s.id,
      person: { id: me.id, displayName: me.displayName },
      status: "booked",
      lateCancel: false,
      pass: passSummary,
      createdAt: new Date(now - day).toISOString(),
      version: "1",
      session: { ...s, myBooking: { bookingId: id(500 + n), status: "booked" } },
    };
  };
  const bookings = [0, 1, 2].map(booking);
  const pass = {
    id: passSummary.id,
    personId: me.id,
    product: { id: id(610), name: "כרטיסייה 10", kind: "punch_card" },
    startsOn: dateIn(now - 30 * day),
    endsOn: passSummary.endsOn,
    entries: 10,
    entriesUsed: 4,
    entriesLeft: 6,
    status: "active",
    source: "desk",
    createdAt: new Date(now - 30 * day).toISOString(),
    version: "1",
    freezes: [],
  };
  const progress = {
    month: today.slice(0, 7),
    timeZone: zone,
    visitsThisMonth: 5,
    monthlyGoal: 8,
    streakWeeks: 3,
    weeks: [0, 1, 2, 3].map((w) => ({ weekStart: dateIn(now - (3 - w) * 7 * day), attended: 2, booked: 3 })),
  };
  const inbox = {
    items: [0, 1, 2].map((n) => ({
      id: id(1000 + n),
      kind: "booking.confirmed",
      data: { sessionId: sessions[4 + n * 3]!.id, bookingId: id(500 + n) },
      createdAt: new Date(now - (n + 1) * 60 * minute).toISOString(),
      readAt: n === 0 ? null : new Date(now - n * 30 * minute).toISOString(),
      text: "נרשמת לשיעור",
      session: {
        id: sessions[4 + n * 3]!.id,
        startsAt: sessions[4 + n * 3]!.startsAt,
        classTypeName: sessions[4 + n * 3]!.classType.name,
        localDate: sessions[4 + n * 3]!.localDate,
        status: "scheduled",
        roomName: "חדר גדול",
        instructorDisplayName: "Gal Coach",
      },
    })),
    unreadCount: 1,
  };
  const organization = {
    id: mockedOrganizationId,
    slug: mockedSlug,
    displayName: "Mock Studio",
    status: "active",
    countryCode: "IL",
    defaultLocale: "he-IL",
    timeZone: zone,
    currencyCode: "ILS",
    joinLinkEnabled: true,
    contact: {
      phone: "+97231234567",
      whatsapp: "+972501234567",
      email: "hello@example.com",
      address: "הרצל 1, תל אביב",
    },
    createdAt: new Date(now - 90 * day).toISOString(),
    version: "1",
  };
  const figures = (k: number) => ({
    sessionsHeld: 20 * k,
    capacity: 240 * k,
    placesBooked: 180 * k,
    attended: 160 * k,
    noShow: 8 * k,
    lateCancellations: 5 * k,
    fillRate: 0.75,
  });

  /** Each answer by the last part of its path; `undefined` for a path no screen here needs. */
  return {
    // GET /organizations/{id} itself: nothing after the studio.
    "": () => organization,
    "/sessions": () => ({ items: sessions }),
    // Days the studio is closed (docs/44): none, unless a spec answers otherwise.
    "/closures": () => ({ items: [] as unknown[] }),
    "/instructors": () => ({ items: [] }),
    "/push/vapid-public-key": () => ({ publicKey: "e2e" }),
    "/me/push-subscriptions": () => ({ items: [] }),
    "/me/milestones": () => ({
      attended: 12,
      reached: [10],
      next: 25,
      hoursOnTheMat: 11,
      longestWeekStreak: 3,
      usualTime: "18:00",
      topInstructor: null,
    }),
    "/me/notification-preferences": () => ({
      groups: ["bookings", "reminders", "studio"].map((group) => ({ group, channels: { inbox: true, push: true } })),
      reminders: { classTomorrow: true, classSoon: true, passEnding: true, entriesLow: true },
      quietHours: null,
      studioQuietHours: { startsLocal: "22:00", endsLocal: "07:00" },
      studioReminders: { classTomorrow: true, classSoon: true, passEnding: true, entriesLow: true },
      timeZone: zone,
      version: "1",
    }),
    [`/public/studios/${mockedSlug}/brand`]: () => ({
      slug: mockedSlug,
      appName: "Mock Studio",
      accentId: "sage",
      logoUrl: null,
      instagramHandle: null,
    }),
    "/booking-policy": () => ({
      freeCancelHours: 12,
      waitlistCutoffHours: 1,
      bookingHorizonDays: 14,
      waitlistEnabled: true,
      requireHealthDeclaration: false,
      version: "1",
    }),
    "/me/passes": () => ({ items: [pass] }),
    "/me/bookings": () => ({ items: bookings }),
    "/me/notifications": () => inbox,
    "/me/home": () => ({
      studio: organization,
      upcomingBookings: bookings,
      week: { from: today, to: dateIn(now + 6 * day), sessions: sessions.slice(0, 21) },
      progress,
      passes: [pass],
      profile,
      notifications: inbox,
      instructors: [],
    }),
    "/me/buddies": () => ({
      items: [1, 2].map((n) => ({ personId: id(700 + n), displayName: names[n]!, since: today })),
    }),
    "/me/share-link": () => ({
      link: {
        id: id(1100),
        code: "noa1",
        channel: "referral",
        template: null,
        sessionId: null,
        url: "https://members.tempo.test/j/noa1",
        createdAt: new Date(now - 10 * day).toISOString(),
      },
      reward: null,
    }),
    "/me/profile": () => profile,
    "/me/health-declaration": () => ({
      declaration: {
        status: "signed",
        formVersion: 1,
        signerRole: "self",
        signedAt: new Date(now - 20 * day).toISOString(),
        expiresAt: new Date(now + 345 * day).toISOString(),
      },
      form: { version: 1, locale: "he-IL", questions: [] },
      required: true,
    }),
    "/me/progress": () => progress,
    "/tags": () => ({
      items: [{ id: id(900), name: "חדשות", color: 2, peopleCount: 3, createdAt: today, version: "1" }],
    }),
    "/people": () => ({ items: names.map((_, n) => person(n)) }),
    "/pass-products": () => ({
      items: [
        { id: id(610), kind: "punch_card", name: "כרטיסייה 10", entries: 10, validDays: 90, priceAgorot: 60000 },
        { id: id(611), kind: "membership", name: "מנוי חודשי", validDays: 30, weeklyCap: 3, priceAgorot: 45000 },
        { id: id(612), kind: "punch_card", name: "שיעור ניסיון", entries: 1, validDays: 14, priceAgorot: 0 },
      ].map((product) => ({ ...product, status: "active", version: "1" })),
    }),
    // The console's settings page: each of its cards reads its own.
    "/brand": () => ({
      appName: "Mock Studio",
      accentId: "sage",
      iconBackground: "paper",
      logoUrl: null,
      logoSmallUrl: null,
      iconUrl: null,
      customized: false,
      version: "1",
    }),
    "/public-page": () => ({
      enabled: true,
      openJoin: true,
      introProductId: id(612),
      suggestWeeklyAt: null,
      version: "1",
      instagramHandle: null,
      referralRewardProductId: null,
      listedProducts: [],
    }),
    "/notification-settings": () => ({
      quietHours: { startsLocal: "22:00", endsLocal: "08:00" },
      reminders: {
        classTomorrow: { enabled: true, sendAtLocal: "18:00" },
        classSoon: { enabled: true, hoursBefore: 2 },
        passEnding: { enabled: true, daysBefore: 7 },
        entriesLow: { enabled: true, entriesLeft: 1 },
      },
      timeZone: zone,
      version: "1",
    }),
    "/notification-templates": () => ({
      items: [
        { kind: "booking.promoted", group: "bookings", customized: [], updatedAt: null },
        { kind: "reminder.class_soon", group: "reminders", customized: ["inbox"], updatedAt: `${today}T10:00:00Z` },
        { kind: "member.milestone", group: "celebrations", customized: [], updatedAt: null },
      ],
    }),
    "/billing": () => ({
      plan: {
        id: id(1200),
        planKey: "pilot",
        displayName: "פיילוט",
        priceMinor: 0,
        currency: "ILS",
        interval: "month",
        entitlements: {},
      },
      state: "active",
      provider: "manual",
      currentPeriodEnd: null,
      entitlements: {},
      version: "1",
    }),
    "/reports/summary": () => ({
      from: dateIn(now - 28 * day),
      to: today,
      timeZone: zone,
      totals: { ...figures(4), activeMembers: 42, newMembers: 6 },
      previous: {
        ...figures(3),
        activeMembers: 38,
        newMembers: 4,
        from: dateIn(now - 56 * day),
        to: dateIn(now - 29 * day),
      },
      weeks: [0, 1, 2, 3].map((w) => ({
        ...figures(1),
        weekStart: dateIn(now - (3 - w) * 7 * day),
        from: dateIn(now - (3 - w) * 7 * day),
        to: dateIn(now - (3 - w) * 7 * day + 6 * day),
      })),
      classTypes: classTypes.map((type) => ({
        ...figures(1),
        classTypeId: type.id,
        name: type.name,
        color: type.color,
      })),
    }),
    "/reports/members-at-risk": () => ({
      today,
      items: [3, 4].map((n) => ({
        personId: id(700 + n),
        displayName: names[n]!,
        lastAttendedOn: dateIn(now - 20 * day),
        passEndsOn: dateIn(now + 10 * day),
      })),
      truncated: false,
    }),
    "/reports/passes-ending": () => ({
      today,
      items: [5, 6].map((n) => ({
        personId: id(700 + n),
        displayName: names[n]!,
        passId: id(620 + n),
        productName: "כרטיסייה 10",
        kind: "punch_card",
        endsOn: dateIn(now + 5 * day),
        entriesLeft: 1,
      })),
      truncated: false,
    }),
    "/reports/sources": () => ({
      days: 30,
      byChannel: [
        { channel: "whatsapp", members: 4, bookings: 10, attended: 8 },
        { channel: "story", members: 2, bookings: 3, attended: 2 },
      ],
      byLink: [],
    }),
  } satisfies Record<string, () => unknown>;
}

export type MockedPath = keyof ReturnType<typeof mockedData>;
