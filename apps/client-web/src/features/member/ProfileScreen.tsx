import type { LegalDocumentId } from "@tempo/legal";
import { Fragment, useState } from "react";
import { Link } from "react-router";
import { Avatar, Button, Card, HealthStatusChip, Icon, IconButton, useToast } from "../../shared/design-system";
import { activeMemberships, membershipRoleName, nameOf, useAccount } from "../../account/account";
import { hasCode } from "../../api/errors";
import { useSignOut } from "../../account/signOut";
import { useStudioProfile } from "../../account/studioProfile";
import { LegalDialog } from "../legal/LegalDialog";
import { ConsentRows } from "./ConsentRows";
import { DeleteAccountDialog } from "./DeleteAccountDialog";
import { EditNameDialog } from "./EditNameDialog";
import { useMyHealthDeclaration } from "./health";
import { GoalDialog } from "./GoalDialog";
import { InstallAppRow } from "./InstallApp";
import { MyDetailsDialog } from "./MyDetailsDialog";
import { PassesCard } from "./Passes";
import { rememberedPassCount } from "./passCount";
import { useMyPasses, useStudioMembership, useStudioRecord } from "./studio";
import { BuddiesCard } from "./BuddiesCard";
import { ReferralCard } from "./ReferralCard";
import { useMyProfile, useUploadPicture } from "./experience";
import { goalText, useMyProgress } from "./progress";
import styles from "./member.module.css";
import { StudioContactCard } from "./StudioContactCard";
import { StudioNotices } from "./StudioNotices";

export function ProfileScreen() {
  const toast = useToast();
  const signOut = useSignOut();
  const [signingOut, setSigningOut] = useState(false);
  const me = useAccount();
  const [editing, setEditing] = useState(false);
  const [details, setDetails] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reading, setReading] = useState<LegalDocumentId | null>(null);
  const soon = () => toast.show({ message: "האפשרות הזו תגיע בקרוב" });
  const studios = activeMemberships(me);
  const studio = useStudioMembership();
  const studioProfile = useStudioProfile(studio?.organization.id);
  const progress = useMyProgress(studio?.organization.id);
  const health = useMyHealthDeclaration(studio?.organization.id);
  const myProfile = useMyProfile(studio?.organization.id ?? "");
  const upload = useUploadPicture(studio?.organization.id ?? "");
  const passes = useMyPasses(studio?.organization.id ?? "", !!studio);
  // A device that never showed this studio's passes can't size their card ahead, so what sits below it waits for
  // them instead of jumping when they load (board #537, O2).
  const holdBelow = !!studio && passes.isPending && rememberedPassCount(studio.organization.id) === null;
  // Whether there is a contact card is known only from the studio's record, so what sits below it waits too.
  const record = useStudioRecord(studio?.organization.id);
  const holdAside = holdBelow || (!!studio && record.isPending);

  const name = nameOf(me);
  return (
    <main className={`tp-page tp-page--tabbar ${styles.screen} ${styles.profile}${studio ? ` ${styles.split}` : ""}`}>
      <header className={styles.header}>
        {studio && myProfile.data ? (
          <label className={styles.avatarPick} aria-label="החלפת התמונה שלי">
            <Avatar name={name} src={myProfile.data.avatarUrl ?? undefined} size="lg" />
            <span className={styles.avatarEdit} aria-hidden="true">
              <Icon name="camera" />
            </span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="tp-sr-only"
              disabled={upload.isPending}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file || !myProfile.data) return;
                if (file.size > 8 * 1024 * 1024) {
                  toast.show({ tone: "danger", message: "התמונה גדולה מ-8 מגה. נסו תמונה קטנה יותר." });
                  return;
                }
                upload.mutate(
                  { purpose: "avatar", ownerId: myProfile.data.id, file },
                  {
                    onSuccess: () => toast.show({ tone: "success", message: "התמונה עודכנה" }),
                    onError: (error) =>
                      toast.show({
                        tone: "danger",
                        // Storage itself refuses a file over the ticket's size (H-1).
                        message: hasCode(error, "media.too_large")
                          ? "התמונה גדולה מ-8 מגה. נסו תמונה קטנה יותר."
                          : "לא הצלחנו לעדכן את התמונה. נסו שוב.",
                      }),
                  },
                );
              }}
            />
          </label>
        ) : (
          <Avatar name={name} size="lg" />
        )}
        <div className={styles.heading}>
          <h1 className={styles.title}>{name}</h1>
          <span className="tp-ltr tp-muted" dir="ltr">
            {me.email}
          </span>
        </div>
        <IconButton icon="edit" label="עריכת פרטים" onClick={() => setEditing(true)} />
      </header>
      <StudioNotices />

      {/* On a computer the passes and the people take the main column, the studio and the settings the side (#485). */}
      {studio && (
        <div className={styles.lead}>
          <PassesCard organizationId={studio.organization.id} />
          {!holdBelow && (
            <>
              <BuddiesCard organizationId={studio.organization.id} />
              <ReferralCard organizationId={studio.organization.id} studioName={studio.organization.displayName} />
            </>
          )}
        </div>
      )}

      {!holdAside && (
        <div className={styles.aside}>
          <Card as="section" small className={styles.studio} aria-label="הסטודיו שלך">
            {studio ? (
              <>
                <span className="tp-rail__logo tp-rail__logo--sm" aria-hidden="true">
                  {studio.organization.displayName.replace(/^סטודיו\s+/, "").charAt(0)}
                </span>
                <div className={styles.studioName}>
                  <div>{studio.organization.displayName}</div>
                  <div className="tp-caption">{membershipRoleName(studio)}</div>
                </div>
                {studios.length > 1 && (
                  <Button variant="ghost" size="sm" onClick={soon}>
                    החלפת סטודיו
                  </Button>
                )}
              </>
            ) : (
              <div className={styles.studioName}>
                <div>עוד לא הצטרפת לסטודיו</div>
                <div className="tp-caption">בקשו מהסטודיו קישור הצטרפות או הזמנה במייל.</div>
              </div>
            )}
          </Card>

          <StudioContactCard contact={record.data?.contact} />

          <Card as="section" tone="cream" className={styles.settings} aria-labelledby="notifications">
            <h2 id="notifications" className={`tp-label tp-muted ${styles.settingsTitle}`}>
              התראות
            </h2>
            <ConsentRows organizationId={studio?.organization.id} studioName={studio?.organization.displayName} />
            <Link to="/profile/notifications" className="tp-setting">
              <span className={styles.settingText}>
                <span>העדפות התראות</span>
                <span className="tp-caption">תזכורות, התראות בטלפון ושעות שקטות</span>
              </span>
              <Icon name="chevron-left" />
            </Link>
          </Card>

          <Card as="section" tone="cream" className={styles.settings} aria-labelledby="account">
            <h2 id="account" className={`tp-label tp-muted ${styles.settingsTitle}`}>
              חשבון
            </h2>
            {studio && studioProfile.data && (
              <>
                <button type="button" className="tp-setting" onClick={() => setDetails(true)}>
                  <span>הפרטים שלי</span>
                  <Icon name="chevron-left" />
                </button>
                <hr className="tp-divider" />
              </>
            )}
            {studio && progress.data && (
              <>
                <button type="button" className="tp-setting" onClick={() => setGoalOpen(true)}>
                  <span className={styles.settingText}>
                    <span>יעד חודשי</span>
                    <span className="tp-caption">{goalText(progress.data.monthlyGoal)}</span>
                  </span>
                  <Icon name="chevron-left" />
                </button>
                <hr className="tp-divider" />
              </>
            )}
            {studio && (
              <>
                <Link to="/profile/health" className="tp-setting">
                  <span>הצהרת בריאות</span>
                  {health.data ? (
                    <HealthStatusChip status={health.data.declaration.status} />
                  ) : (
                    <Icon name="chevron-left" />
                  )}
                </Link>
                <hr className="tp-divider" />
              </>
            )}
            <InstallAppRow />
            <button type="button" className="tp-setting" onClick={soon}>
              <span>קבלות ותשלומים</span>
              <Icon name="chevron-left" />
            </button>
            <hr className="tp-divider" />
            <div className="tp-setting">
              <span>שפה</span>
              <span className="tp-muted">עברית</span>
            </div>
            <hr className="tp-divider" />
            {(
              [
                ["terms", "תנאי השימוש"],
                ["privacy", "מדיניות הפרטיות"],
                ["accessibility", "הצהרת נגישות"],
              ] as const
            ).map(([id, label]) => (
              <Fragment key={id}>
                <button type="button" className="tp-setting" onClick={() => setReading(id)}>
                  <span>{label}</span>
                  <Icon name="chevron-left" />
                </button>
                <hr className="tp-divider" />
              </Fragment>
            ))}
            <button type="button" className="tp-setting" onClick={() => setDeleting(true)}>
              <span className={styles.settingText}>
                <span>מחיקת החשבון</span>
                <span className="tp-caption">ההתחברות נמחקת, הרשומה בסטודיו נשארת</span>
              </span>
              <Icon name="chevron-left" />
            </button>
          </Card>

          <Button
            variant="ghost-danger"
            block
            loading={signingOut}
            onClick={() => {
              setSigningOut(true);
              void signOut();
            }}
          >
            התנתקות
          </Button>
        </div>
      )}

      <EditNameDialog open={editing} onClose={() => setEditing(false)} name={me.displayName ?? ""} />
      {goalOpen && studio && progress.data && (
        <GoalDialog
          organizationId={studio.organization.id}
          goal={progress.data.monthlyGoal}
          onClose={() => setGoalOpen(false)}
        />
      )}
      {reading && <LegalDialog document={reading} onClose={() => setReading(null)} />}
      {deleting && <DeleteAccountDialog onClose={() => setDeleting(false)} />}
      {details && studio && studioProfile.data && (
        <MyDetailsDialog
          organizationId={studio.organization.id}
          studioName={studio.organization.displayName}
          profile={studioProfile.data}
          onClose={() => setDetails(false)}
        />
      )}
    </main>
  );
}
