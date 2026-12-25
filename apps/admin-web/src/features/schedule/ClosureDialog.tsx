import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { unwrap, type Schemas } from "@tempo/api-client";
import { useState, type FormEvent } from "react";
import { useApi } from "../../api/ApiProvider";
import { errorMessage, hasCode } from "../../api/errors";
import {
  Banner,
  Button,
  Checkbox,
  DateInput,
  Dialog,
  Field,
  Input,
  Skeleton,
  Textarea,
  TemplatePreview,
  useToast,
} from "../../shared/design-system";
import { addDays, dayOfWeek, formatDate, formatDayMonth, type IsoDate } from "../../shared/utilities/dates";
import { clockTime } from "../../shared/utilities/times";
import { useStudio } from "../console/studio";
import { scheduleKeys, weekdayNames } from "./queries";
import styles from "./schedule.module.css";

type Preview = Schemas["ClosurePreview"];
type Closure = Schemas["Closure"];

/** The contract's limits (docs/44 HC-1, `CreateClosureRequest`, `AnnouncementInput`). */
const maxDays = 60;
const maxAhead = 365;
const titleMax = 80;
const subjectMax = 80;
const bodyMax = 1000;

/** "ב־21.04.2027" for one day, "מ־21.04 עד 28.04.2027" for a range. */
export function closureDates(startsOn: IsoDate, endsOn: IsoDate): string {
  return startsOn === endsOn ? `ב־${formatDate(startsOn)}` : `מ־${formatDayMonth(startsOn)} עד ${formatDate(endsOn)}`;
}

const count = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);
const classes = (n: number) => count(n, "שיעור אחד", "שיעורים");
const people = (n: number) => count(n, "אדם אחד", "אנשים");

/** "7 מקומות שמורים ו־1 בהמתנה", "3 בהמתנה", "מקום אחד שמור": never a zero. */
function placesLine(booked: number, waitlisted: number): string {
  const held = booked === 0 ? null : booked === 1 ? "מקום אחד שמור" : `${booked} מקומות שמורים`;
  const waiting = waitlisted === 0 ? null : `${waitlisted} בהמתנה`;
  return [held, waiting].filter(Boolean).join(" ו־");
}

function dayCount(startsOn: IsoDate, endsOn: IsoDate): number {
  return Math.round((Date.parse(endsOn) - Date.parse(startsOn)) / 86_400_000) + 1;
}

/** The message the console offers, from the title and the dates; the owner edits it (docs/44 section 3). */
function draftMessage(title: string, startsOn: IsoDate, endsOn: IsoDate, cancels: boolean, extend: boolean) {
  const lines = [`הסטודיו סגור ${closureDates(startsOn, endsOn)}${title ? ` (${title})` : ""}.`];
  if (cancels) lines.push("השיעורים בימים האלה בוטלו. מי שנרשם עם כרטיסייה קיבל את הכניסה בחזרה.");
  if (extend) lines.push("הכרטיסיות והמנויים הוארכו בימים הסגורים.");
  return { subject: title || "הסטודיו סגור", body: lines.join(" ") };
}

/**
 * "סגירת הסטודיו" (docs/44): one day or a range closes at once. The preview shows the classes and places it cancels
 * before anything is written, and one message goes to the whole studio instead of one per class.
 */
export function ClosureDialog({ today, timeZone, onClose }: { today: IsoDate; timeZone: string; onClose: () => void }) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { organizationId } = useStudio();
  const [startsOn, setStartsOn] = useState<IsoDate | null>(null);
  const [endsOn, setEndsOn] = useState<IsoDate | null>(null);
  const [title, setTitle] = useState("");
  const [extendPasses, setExtendPasses] = useState(false);
  const [sendMessage, setSendMessage] = useState(true);
  // null until edited: the draft follows the title, the dates and the options.
  const [subject, setSubject] = useState<string | null>(null);
  const [body, setBody] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const lastDay = endsOn ?? startsOn;
  const errors = {
    startsOn: startsOn === null ? "בחרו את היום הראשון" : null,
    endsOn:
      startsOn !== null && lastDay !== null && lastDay < startsOn
        ? "היום האחרון לא יכול להיות לפני הראשון"
        : startsOn !== null && lastDay !== null && dayCount(startsOn, lastDay) > maxDays
          ? `אפשר לסגור עד ${maxDays} ימים ברצף`
          : null,
    title: title.trim() === "" ? "כתבו שם קצר, למשל: חג הפסח" : null,
  };
  const dates = !errors.startsOn && !errors.endsOn && startsOn && lastDay ? { startsOn, endsOn: lastDay } : null;

  const preview = useQuery({
    queryKey: [...scheduleKeys.closures(organizationId), "preview", dates],
    enabled: dates !== null,
    retry: false,
    queryFn: () =>
      unwrap(
        api.POST("/api/v1/organizations/{organizationId}/closures/preview", {
          params: { path: { organizationId } },
          body: dates!,
        }),
      ),
  });
  const shown: Preview | undefined = dates ? preview.data : undefined;
  const cancelsPlaces = shown ? shown.totals.booked + shown.totals.waitlisted > 0 : false;
  const messageRequired = cancelsPlaces;
  const withMessage = messageRequired || sendMessage;
  const draft = dates
    ? draftMessage(title.trim(), dates.startsOn, dates.endsOn, cancelsPlaces, extendPasses)
    : { subject: "", body: "" };
  const message = { subject: (subject ?? draft.subject).trim(), body: (body ?? draft.body).trim() };
  const tooMany = shown !== undefined && withMessage && shown.recipients > shown.maxRecipients;
  const messageErrors = {
    subject: withMessage && !message.subject ? "כתבו נושא קצר." : null,
    body: withMessage && !message.body ? "כתבו מה תרצו לספר לסטודיו." : null,
  };

  const close = useMutation({
    mutationKey: [organizationId, "schedule.closure.create"],
    mutationFn: (input: Schemas["CreateClosureRequest"]) =>
      unwrap(
        api.POST("/api/v1/organizations/{organizationId}/closures", {
          params: { path: { organizationId } },
          body: input,
        }),
      ),
    onSuccess: (closure: Closure) => {
      const sessions = closure.summary?.sessions;
      toast.show({
        tone: "success",
        icon: "check",
        message:
          `הסטודיו סגור ${closureDates(closure.startsOn, closure.endsOn)}.` +
          (sessions ? ` ${sessions === 1 ? "שיעור אחד בוטל" : `${sessions} שיעורים בוטלו`}.` : ""),
      });
      onClose();
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: scheduleKeys.all(organizationId) }),
  });

  const allErrors: Record<string, string | null> = { ...errors, ...messageErrors };
  const shownError = (key: keyof typeof errors | keyof typeof messageErrors) =>
    submitted ? (allErrors[key] ?? undefined) : undefined;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!dates || errors.title || !shown || tooMany || messageErrors.subject || messageErrors.body) return;
    close.mutate({
      ...dates,
      title: title.trim(),
      extendPasses,
      announcement: withMessage ? message : null,
    });
  };

  const confirmLabel =
    shown && shown.totals.sessions > 0 ? `סגירה וביטול ${classes(shown.totals.sessions)}` : "סגירת הסטודיו";

  return (
    <Dialog
      open
      onClose={onClose}
      title="סגירת הסטודיו"
      description="לחג או לחופשה: השיעורים בימים האלה מתבטלים יחד, והסטודיו מקבל הודעה אחת במקום הודעה על כל שיעור."
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={close.isPending}>
            ביטול
          </Button>
          <Button
            type="submit"
            form="closure"
            variant="danger"
            icon="calendar"
            loading={close.isPending}
            disabled={dates !== null && (preview.isPending || preview.isError || tooMany)}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form id="closure" className="tp-stack" onSubmit={submit} noValidate>
        <div className="tp-row" style={{ alignItems: "flex-start" }}>
          <Field label="מיום" required error={shownError("startsOn")}>
            <DateInput
              value={startsOn}
              onChange={(value) => {
                setStartsOn(value);
                if (value && endsOn && endsOn < value) setEndsOn(null);
              }}
              min={today}
              max={addDays(today, maxAhead)}
              today={today}
            />
          </Field>
          <Field
            label="עד יום"
            help={
              dates
                ? dates.startsOn === dates.endsOn
                  ? "יום אחד"
                  : `${dayCount(dates.startsOn, dates.endsOn)} ימים`
                : "ריק: יום אחד"
            }
            error={shownError("endsOn") ?? (errors.endsOn && endsOn ? errors.endsOn : undefined)}
          >
            <DateInput
              value={endsOn}
              onChange={setEndsOn}
              min={startsOn ?? today}
              max={addDays(startsOn ?? today, maxDays - 1)}
              today={today}
            />
          </Field>
        </div>
        <Field label="שם הסגירה" required help="כך יופיע לחברים בלוח, בימים הסגורים." error={shownError("title")}>
          <Input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={titleMax}
            dir="auto"
            placeholder="למשל: חג הפסח"
          />
        </Field>

        {dates && <PreviewSection preview={preview} endsOn={dates.endsOn} timeZone={timeZone} />}

        {shown && (
          <div>
            <Checkbox
              label="להאריך את הכרטיסיות והמנויים בימים הסגורים"
              checked={extendPasses}
              onChange={(event) => setExtendPasses(event.target.checked)}
            />
            <p className="tp-caption tp-muted">
              {shown.totals.passes === 0
                ? "אין כרטיסיות או מנויים שתקפים בימים האלה."
                : `${shown.totals.passes === 1 ? "כרטיסייה או מנוי אחד יקבלו" : `${shown.totals.passes} כרטיסיות ומנויים יקבלו`} את הימים הסגורים בחזרה, בסוף התוקף.`}
            </p>
          </div>
        )}

        {shown && (
          <fieldset className={styles.message}>
            <legend>הודעה לסטודיו</legend>
            {messageRequired ? (
              <p className="tp-caption tp-muted">
                חובה כשמתבטלים מקומות. מי שאיבד מקום מקבל אותה גם אם כיבה עדכוני סטודיו.
              </p>
            ) : (
              <Checkbox
                label="לשלוח הודעה לכל הסטודיו"
                checked={sendMessage}
                onChange={(event) => setSendMessage(event.target.checked)}
              />
            )}
            {withMessage && (
              <>
                {tooMany ? (
                  <Banner tone="warning" icon="info">
                    בסטודיו {shown.recipients} חברים פעילים, ואפשר לשלוח הודעה כזו לעד {shown.maxRecipients}. לכן אי
                    אפשר לסגור מכאן כרגע.
                  </Banner>
                ) : (
                  <p className="tp-caption tp-muted" data-testid="closure-recipients">
                    ההודעה תגיע ל־{people(shown.recipients)}, אחת לכל אחד.
                  </p>
                )}
                <Field
                  label="נושא"
                  required
                  help={`${message.subject.length} מתוך ${subjectMax} תווים`}
                  error={shownError("subject")}
                >
                  <Input
                    value={subject ?? draft.subject}
                    onChange={(event) => setSubject(event.target.value)}
                    maxLength={subjectMax}
                    dir="auto"
                  />
                </Field>
                <Field
                  label="ההודעה"
                  required
                  help={`${(body ?? draft.body).length} מתוך ${bodyMax} תווים. **מודגש** ושורה ריקה בין פסקאות.`}
                  error={shownError("body")}
                >
                  <Textarea
                    value={body ?? draft.body}
                    onChange={(event) => setBody(event.target.value)}
                    maxLength={bodyMax}
                    rows={4}
                    dir="auto"
                  />
                </Field>
                {(message.subject || message.body) && (
                  <TemplatePreview channel="inbox" subject={message.subject} body={message.body} />
                )}
              </>
            )}
          </fieldset>
        )}

        {close.isError && (
          <Banner tone="danger" icon="info">
            {closeError(close.error)}
          </Banner>
        )}
      </form>
    </Dialog>
  );
}

/** What closing would cancel: the totals, who no message reaches, and the classes themselves. */
function PreviewSection({
  preview,
  endsOn,
  timeZone,
}: {
  preview: ReturnType<typeof useQuery<Preview>>;
  endsOn: IsoDate;
  timeZone: string;
}) {
  if (preview.isError)
    return (
      <Banner tone={hasCode(preview.error, "closure.overlap") ? "warning" : "danger"} icon="info">
        {previewError(preview.error)}
      </Banner>
    );
  if (!preview.data)
    return (
      <div aria-busy="true">
        <span className="tp-sr-only">בודקים אילו שיעורים יתבטלו…</span>
        <Skeleton height={72} />
      </div>
    );
  const { totals, sessions, scheduledThrough } = preview.data;
  return (
    <section className={styles.preview} aria-label="מה יתבטל" data-testid="closure-preview">
      {totals.sessions === 0 ? (
        <p>אין שיעורים בימים האלה, ולכן שום הרשמה לא תתבטל.</p>
      ) : (
        <p>
          <b>{classes(totals.sessions)}</b> יתבטלו
          {totals.booked + totals.waitlisted > 0 ? (
            <>
              , עם {placesLine(totals.booked, totals.waitlisted)}, של <b>{people(totals.people)}</b>. כניסות מכרטיסיות
              יחזרו, ואף ביטול לא ייחשב מאוחר.
            </>
          ) : (
            ". אף אחד עוד לא נרשם אליהם."
          )}
        </p>
      )}
      {totals.withoutLogin > 0 && (
        <Banner tone="warning" icon="phone">
          {totals.withoutLogin === 1
            ? "לאחד מהם אין חשבון באפליקציה, ולכן ההודעה לא תגיע אליו. כדאי להתקשר."
            : `ל־${totals.withoutLogin} מהם אין חשבון באפליקציה, ולכן ההודעה לא תגיע אליהם. כדאי להתקשר.`}
        </Banner>
      )}
      {scheduledThrough < endsOn && (
        <p className="tp-caption tp-muted">
          השיעורים הקבועים נוצרים בלוח עד {formatDate(scheduledThrough)}. אלה שייפלו בימים הסגורים אחר כך ייווצרו כבר
          מבוטלים.
        </p>
      )}
      {sessions.length > 0 && (
        <details className={styles.cancelled}>
          <summary>השיעורים שיתבטלו</summary>
          <ul className={styles.previewList}>
            {sessions.map((session) => (
              <li key={session.sessionId}>
                <span className="tp-num">
                  {weekdayNames[dayOfWeek(session.localDate)]} {formatDayMonth(session.localDate)} ·{" "}
                  {clockTime(session.startsAt, timeZone)}
                </span>{" "}
                {session.classTypeName}
                {session.instructorName && ` · ${session.instructorName}`}
                <span className="tp-caption tp-muted">
                  {" "}
                  · {session.booked} רשומים{session.waitlisted > 0 && `, ${session.waitlisted} בהמתנה`}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function previewError(error: unknown): string {
  if (hasCode(error, "closure.overlap")) return "יש כבר סגירה שנוגעת בימים האלה. בטלו אותה קודם, או בחרו ימים אחרים.";
  if (hasCode(error, "startsOn.invalid")) return "אפשר לסגור מהיום ועד שנה קדימה.";
  if (hasCode(error, "endsOn.invalid")) return `אפשר לסגור עד ${maxDays} ימים ברצף.`;
  return errorMessage(error, "לא הצלחנו לבדוק אילו שיעורים יתבטלו. נסו שוב.");
}

function closeError(error: unknown): string {
  if (hasCode(error, "closure.overlap")) return "יש כבר סגירה שנוגעת בימים האלה, ולכן הסטודיו לא נסגר.";
  if (hasCode(error, "closure.announcement_required")) return "בינתיים נרשמו לשיעורים בימים האלה. כתבו הודעה לסטודיו.";
  if (hasCode(error, "announcement.too_many_recipients"))
    return "יש בסטודיו יותר חברים פעילים ממה שהודעה כזו יכולה להגיע אליהם, ולכן הסטודיו לא נסגר.";
  if (hasCode(error, "announcement.invalid")) return "הנושא צריך להיות שורה אחת, וההודעה לא ריקה.";
  if (hasCode(error, "title.invalid")) return "שם הסגירה צריך להיות שורה אחת, עד 80 תווים.";
  if (hasCode(error, "startsOn.invalid") || hasCode(error, "endsOn.invalid"))
    return `אפשר לסגור מהיום ועד שנה קדימה, עד ${maxDays} ימים ברצף.`;
  return errorMessage(error, "לא הצלחנו לסגור את הסטודיו. שום דבר לא השתנה. נסו שוב.");
}

/**
 * Taking a closure back before its first day (docs/44 section 5). The classes open again, empty: the places that were
 * cancelled do not come back, so the console offers a message that says to book again.
 */
export function UndoClosureDialog({ closure, onClose }: { closure: Closure; onClose: () => void }) {
  const api = useApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { organizationId } = useStudio();
  const range = closureDates(closure.startsOn, closure.endsOn);
  const draft = {
    subject: "הסטודיו פתוח",
    body: `הסטודיו יהיה פתוח בכל זאת ${range}. השיעורים חזרו ללוח, ומי שהיה רשום צריך להירשם אליהם שוב.`,
  };
  const [sendMessage, setSendMessage] = useState(true);
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [submitted, setSubmitted] = useState(false);
  const message = { subject: subject.trim(), body: body.trim() };
  const missing = sendMessage && (!message.subject || !message.body);

  const undo = useMutation({
    mutationKey: [organizationId, "schedule.closure.undo"],
    mutationFn: () =>
      unwrap(
        api.POST("/api/v1/organizations/{organizationId}/closures/{closureId}/undo", {
          params: { path: { organizationId, closureId: closure.id } },
          body: { announcement: sendMessage ? message : null },
        }),
      ),
    onSuccess: (undone) => {
      toast.show({
        tone: "success",
        icon: "check",
        message:
          `הסגירה בוטלה. ${undone.sessionsReopened === 1 ? "שיעור אחד חזר" : `${undone.sessionsReopened} שיעורים חזרו`} ללוח.` +
          (undone.passesKept > 0
            ? ` ${undone.passesKept === 1 ? "כרטיסייה אחת שומרת" : `${undone.passesKept} כרטיסיות שומרות`} את ההארכה, כי כבר נרשמו בה לימים האלה.`
            : ""),
      });
      onClose();
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: scheduleKeys.all(organizationId) }),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!missing) undo.mutate();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="ביטול הסגירה"
      description={`${closure.title}, ${range}. השיעורים שבוטלו ייפתחו שוב, ריקים: ההרשמות שבוטלו לא חוזרות מעצמן.`}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={undo.isPending}>
            השארת הסגירה
          </Button>
          <Button type="submit" form="closure-undo" loading={undo.isPending}>
            ביטול הסגירה
          </Button>
        </>
      }
    >
      <form id="closure-undo" className="tp-stack" onSubmit={submit} noValidate>
        {closure.summary && closure.summary.passesExtended > 0 && (
          <p className="tp-caption tp-muted">
            הימים שנוספו ל־{closure.summary.passesExtended} כרטיסיות ומנויים יורדו, חוץ מכרטיסייה שכבר נרשמו בה לימים
            האלה.
          </p>
        )}
        <Checkbox
          label="לשלוח הודעה לכל הסטודיו"
          checked={sendMessage}
          onChange={(event) => setSendMessage(event.target.checked)}
        />
        {sendMessage && (
          <>
            <Field label="נושא" required error={submitted && !message.subject ? "כתבו נושא קצר." : undefined}>
              <Input
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                maxLength={subjectMax}
                dir="auto"
              />
            </Field>
            <Field
              label="ההודעה"
              required
              help={`${body.length} מתוך ${bodyMax} תווים`}
              error={submitted && !message.body ? "כתבו מה תרצו לספר לסטודיו." : undefined}
            >
              <Textarea
                value={body}
                onChange={(event) => setBody(event.target.value)}
                maxLength={bodyMax}
                rows={3}
                dir="auto"
              />
            </Field>
          </>
        )}
        {undo.isError && (
          <Banner tone="danger" icon="info">
            {undoError(undo.error)}
          </Banner>
        )}
      </form>
    </Dialog>
  );
}

function undoError(error: unknown): string {
  if (hasCode(error, "closure.started"))
    return "הסגירה כבר התחילה, ולכן אי אפשר לבטל אותה. אפשר להוסיף שיעור חד־פעמי ביום סגור.";
  if (hasCode(error, "closure.undone") || hasCode(error, "closure.not_found")) return "הסגירה הזו כבר בוטלה.";
  if (hasCode(error, "announcement.too_many_recipients"))
    return "יש בסטודיו יותר חברים פעילים ממה שהודעה כזו יכולה להגיע אליהם. בטלו בלי הודעה, או נסו שוב.";
  if (hasCode(error, "announcement.invalid")) return "הנושא צריך להיות שורה אחת, וההודעה לא ריקה.";
  return errorMessage(error, "לא הצלחנו לבטל את הסגירה. נסו שוב.");
}
