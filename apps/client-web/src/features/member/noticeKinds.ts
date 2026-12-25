import type { InboxItem } from "./studio";

/**
 * The kinds of in-app notification this app can show; an unknown one is left out. Their words are in InboxScreen.tsx.
 * They live apart because the home counts them too, and must not load the whole inbox with the first screen.
 */
const kinds = [
  "booking.promoted",
  "booking.promotion_failed",
  "booking.moved",
  "session.cancelled",
  "session.message",
  "waitlist.expired",
  "reminder.class_tomorrow",
  "reminder.class_soon",
  "pass.frozen",
  "reminder.pass_ending",
  "reminder.entries_low",
  "member.milestone",
  "member.referral_rewarded",
  "studio.announcement",
  "studio.closed",
] as const;

export type NoticeKind = (typeof kinds)[number];
export type KnownNotice = InboxItem & { kind: NoticeKind };

export function knownNotices(items: readonly InboxItem[]): KnownNotice[] {
  return items.filter((item): item is KnownNotice => (kinds as readonly string[]).includes(item.kind));
}
