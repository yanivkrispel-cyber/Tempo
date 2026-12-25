# Closing the studio for a holiday or a break

> **Status:** approved on board #746 (K8, DECISION L-2, 2026-12-25) and built; Kris can reverse any of the rules HC-1
> to HC-9.
> **Related:** docs/29 sections 4.2 and 6 (cancelling one class), 16.4 (freezing a membership); docs/30 sections 5 and
> 7 (preferences, announcements). The routes are in `contracts/openapi/tempo-api.v1.yaml`.

## 1. Why

A studio that closes for Passover cancels its classes one at a time today. Every member gets one notice per class, a
class that the daily job has not created yet still appears later, and the member app shows a cancelled list or an empty
week with no reason. One action should close a day or a range, say it once, and be easy to take back.

## 2. The rules

| # | Rule |
|---|---|
| HC-1 | **What closes.** One day or a range of studio dates, 1 to 60 days, starting today or later and at most a year ahead. Two closures never overlap (409 `closure.overlap`). |
| HC-2 | **Which classes.** Every class in the range that has not started: weekly, one-off and events. A class already cancelled stays as it was. A class of today that has started goes on. |
| HC-3 | **Classes not created yet.** The timetable is created eight weeks ahead. The closure is remembered, so a weekly class that falls inside it later is created already cancelled. Changing or adding a weekly class respects it too. |
| HC-4 | **Bookings and waitlists.** Exactly as for one cancelled class (docs/29 C-8): every booked or waiting place is cancelled with the reason `session_cancelled`, the entry goes back, and it is never a late cancel. |
| HC-5 | **One message.** The owner's text goes out once to every active member. No notice per class. |
| HC-6 | **Extending passes.** An option, off by default. Each pass valid on closed days gets those days back (section 4). |
| HC-7 | **Undo.** Until the day before the closure starts. The classes come back; the cancelled places do not (section 5). |
| HC-8 | **An exception.** Staff may still add a one-off class on a closed day, for example a holiday workshop. It is open like any other. |
| HC-9 | **Who.** `schedule.manage` (owner and admin) closes, previews and undoes. Everyone who sees the timetable sees the closure's dates and title. |

## 3. The message

- It is a studio announcement: a subject and a text, stored once in `notifications.announcements`. The console writes a
  draft from the title and the dates, and the owner edits it.
- It is required when the closure cancels at least one place (400 `closure.announcement_required`), and optional
  otherwise.
- Each active member gets **one** inbox item. Someone who lost a place gets the kind `studio.closed`, which belongs to
  the bookings group, so having switched off studio news does not hide it. Everyone else gets `studio.announcement`.
  Both show the same text. Push carries the kind only, as for every announcement.
- A closure counts toward the three announcements a day but is never refused for them: a member whose class is
  cancelled must be told. More than 500 active members is 409 `announcement.too_many_recipients`, and then nothing is
  closed.
- Someone with a place and no login gets no message, as today. The preview counts them (`withoutLogin`), so staff can
  call.

## 4. Extending passes

Applies to punch cards and memberships that are active when the studio closes and valid on at least one closed day.

- Days given = closed days on which the pass was valid, less days it was already frozen (a freeze gave those back).
- The days are added to the pass's end. If the pass ends inside the closure, they are counted from the closure's last
  day, or they would fall on closed days and be worth nothing.
- Example: closed 21.4 to 28.4. A membership to 30.6 now ends on 8.7. One that ended on 23.4 (three closed days) now
  ends on 1.5.
- What each pass got is recorded, so an undo takes back exactly that. A pass sold after the closure was made gets
  nothing: its buyer knew the dates.
- A freeze added after the closure does not know of it: on days that are both closed and frozen, the pass gets the days
  twice. Staff who freeze a pass over a closure should freeze only the other days.

## 5. Undo

- Allowed while the studio's today is before the first closed day; from that day on, 409 `closure.started`.
- The classes the closure cancelled open again, empty. A weekly class that ended in the meantime stays cancelled on
  dates after its end, and so does one on a weekday the class has since left: it would open beside its replacement.
  Classes cancelled one by one stay cancelled.
- A weekly class that moved to another hour in the meantime comes back at the old hour where someone had booked. The
  owner sees it in the timetable and can cancel it.
- **Places are not restored.** People were told, their entries went back, and they may have booked something else. The
  owner may send one message with the undo ("we are open after all, book again"); the console offers a draft.
  That message has the same limit of 500 members: above it the undo is refused with 409
  `announcement.too_many_recipients`, and works without a message.
- The days given to passes are taken back. A pass that already holds a place, or whose owner waits for one, in those
  days keeps them; the answer counts these (`passesKept`).

## 6. Data (migration 0047)

- `scheduling.closures`: id, first and last day, title, `extend_passes`, counts for the console (classes, places,
  passes), status `active` or `undone`, who and when. Row-level security as in 0010; the platform role reads it for the
  daily job.
- `scheduling.sessions.closure_id`: nullable, set only on classes this closure cancelled, so undo knows them.
- `scheduling.closure_pass_extensions`: closure, pass, days. No person id.
- Nothing is dropped or rewritten, and the code before 0047 runs on this schema, so a rollback needs no migration.
- One transaction does all of it. Two closures at once wait for each other on an advisory lock per studio.
- Whatever creates weekly classes shares that lock. The daily job creates them for all studios in one transaction, so a
  closure pressed while it runs waits until it ends. Before there are many studios, the job should commit per studio.
- The audit records `studio.closed` and `studio.closure_undone` with dates and counts, never the text.

## 7. Routes

| Route | Permission | What |
|---|---|---|
| `GET /organizations/{id}/closures?from&to` | `schedule.view` | Active closures that touch the range. Counts only for `schedule.manage`. |
| `POST /organizations/{id}/closures/preview` | `schedule.manage` | Writes nothing: the classes with their places, people, passes, recipients. |
| `POST /organizations/{id}/closures` | `schedule.manage` | Closes. |
| `POST /organizations/{id}/closures/{closureId}/undo` | `schedule.manage` | Takes it back, with an optional message. |

The member app shows the closure's title and dates on its days, and leaves out the cancelled classes there.

## 8. Not in this version

- Shortening or moving a closure. Before it starts: undo and close again. After: add one-off classes (HC-8).
- Closing one room or one instructor's classes.
- The weekly streak: a week with no classes breaks it today, closed or not. Worth a follow-up, since a holiday week
  would otherwise cost members a streak they could not keep.
- The public studio page shows no classes in a closed range and no reason.
