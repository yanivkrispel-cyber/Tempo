# Runbook: restoring the database (Neon point-in-time restore)

Written on the night of 2026-10-15 (board #136, B2) after the first restore drill on dev. docs/01 section 28 asks
for a drill before the first paying studio; this is it, and the way to repeat it.

## What the drill showed (dev, 2026-10-15, 22:4x Israel time)

| Measure | Result |
|---|---|
| Restore window (history retention) | **6 hours** on the Free plan (`history_retention_seconds` = 21600); up to 7 days on Launch |
| Time to a branch 30 minutes back, with a read-only endpoint | **4.1 s** |
| Migrations on the restored branch | the same 10 as main (`platform.schema_versions`) |
| Row counts | identical except the rows written after the restore point (invitations, people, audit events) |
| Whole drill, branch deleted at the end | 12.4 s |

So the RPO on Free is "any point in the last 6 hours", and the RTO of the database step itself is seconds. What
takes longer is deciding, and pointing the environment at the restored branch (below).

## Repeating the drill

```text
node tools/scripts/neon-restore-drill.mjs --environment dev [--minutes-ago 30] [--profile tempo]
```

Needs `ssm:GetParameter` on `/tempo/<env>/neon/api-key` (the parameter the usage-check Lambda reads). The script
creates `restore-drill-<timestamp>` from the main branch as of that moment, compares the migration journal and the
row counts of the tenant tables with main over Neon's SQL-over-HTTP endpoint, and deletes the branch. `--keep`
leaves it for a look in the Neon console (it counts toward the project's storage; delete it after). Nothing on the
main branch changes, and no connection string or key is printed.

Run it once a month, and before every plan change on Neon; put the numbers in the table above.

## A real restore

A restore in Neon is a **branch from the past**; the main branch is never rewound in place. Steps, as the owner:

1. **Stop the writes.** Dev: nothing to do beyond telling the board. Prod (later): suspend the API through
   the restricted-mode switch or scale the function's reserved concurrency to 0, so no new rows land on the bad
   state.
2. **Pick the point.** Find the moment before the damage from the audit log (`audit.audit_events`, every write has
   one) or the deploy run time. It must be inside the window (6 hours on Free).
3. **Branch from it.** Neon console, Branches, "Restore" on `production`, or
   `node tools/scripts/neon-restore-drill.mjs --minutes-ago <n> --keep`. Give the branch a read-write endpoint.
4. **Check it.** The drill's checks (journal, counts), then a look at the rows that matter for the incident.
5. **Switch the environment to it.** Two places name the database, and both must change (corrected on board #746:
   until then this step named only the first):
   - `/tempo/<env>/db/neon-connection-string` in SSM, the direct endpoint: the migrator reads it. A human writes it.
   - `neon.pooledHost` in `infrastructure/config/<environment>.ts`, the new branch's pooled host: the API and the worker
     get it as `DATABASE_HOST` from the deploy. A PR through the gate and a deploy (about the time of any deploy), so
     nothing reads the new branch before that. The role passwords stay the same, because Neon copies roles to a branch.
6. **Make it the default.** In the Neon console set the restored branch as the project's default and rename the
   old `production` to `production-before-<date>`; delete it once nobody needs it (storage).
7. **Write it down.** An incident note in `docs/claude-memory/project-status.md` with the restore point, what was
   lost (the rows after it), and why.

Rows written after the restore point are gone; the audit log on the old branch still has them, which is why the old
branch is renamed and kept for a while rather than deleted.

## Restore from the daily dump

For what Neon's window cannot give back: damage found after more than 6 hours, or a Neon project that is gone. Built and
rehearsed on dev on board #746 (K2).

### The backup

```text
node tools/scripts/db-backup.mjs --new-key <file>          once; then copy the key offline
TEMPO_BACKUP_KEY_FILE=<file> TEMPO_BACKUP_DIR=<folder> node tools/scripts/db-backup.mjs
```

- `pg_dump` of the main branch, encrypted with AES-256-GCM as it arrives; it is never on disk in the clear. Docker must be
  up (the `postgres:18` container). Next to each dump is a small JSON with the row counts, which the drill needs.
- The script refuses to run without the key file, and refuses a key or a folder inside the repository. The folder defaults
  to `tempo-backups` in the user's home.
- **Without the key no backup opens.** Its offline copy is Kris's, together with the health key's (#308). The dump holds
  health answers as ciphertext only: reading them needs `/tempo/<env>/health/data-key/<version>` too.
- **Not decided or built:** where the file goes besides that machine (`--upload` refuses until #746 Q-3), what runs the
  script every day, and how long old dumps are kept. Until then a backup exists only when someone runs it.
- Each run reads every row out of Neon uncompressed: 6.9 MB on 2026-12-25, so a daily run uses about 210 MB of the Free
  plan's 5 GB a month. It grows with the data.

### What the drill showed (dev, 2026-12-25, from Kris's machine)

| Measure | Result |
|---|---|
| Database | 22 MB, 68 tables, 24,458 rows, 46 migrations; 1.9 MB encrypted |
| Backup | dump 14.7 s, whole run 18.7 s |
| Restore into an empty database on a fresh branch | `pg_restore` 30.3 s |
| Whole drill, branch deleted at the end | 47.4 s |
| Compared with main | the same migrations, rows in every table, policies, grants, indexes, constraints, functions and owners |

RPO: the age of the last dump. The first try found that the dump carried a default privilege of Neon's own superuser in
`public`, which nobody else can restore. The dump now leaves `public` out, and the backup stops if a table is ever there.

### Repeating the drill

```text
TEMPO_BACKUP_KEY_FILE=<file> TEMPO_BACKUP_DIR=<folder> node tools/scripts/db-restore-drill.mjs [--file <backup>] [--keep]
```

It takes the newest dump, restores it into the database `restored` on a new branch, compares, and deletes the branch. Once
a month with the drill above, and after every change of the key.

### A real restore from a dump

1. Stop the writes, as in "A real restore" step 1.
2. Run the drill with `--file <backup> --keep`. It must end with `PASSED`.
3. Continue with "A real restore" from step 4. In step 5 the connection string ends with **the database name
   `restored`**, and `neon.databaseName` changes to it in the same PR as `neon.pooledHost`.

**If the Neon project itself is gone,** these scripts are not enough: they put the dump in a branch of the same project,
where the roles already exist. A new project first needs the three roles (`tempo_migrator`, `tempo_app`,
`tempo_platform`) with their passwords from SSM. Not rehearsed.

## A new Cognito pool (the database is kept, the pool is not)

Written on board #686 (2026-12-10) for `production-readiness.md` ("a new Cognito pool changes every user's `sub`").
**The database half (steps 5 and 6) was rehearsed on board #746 (2026-12-25)** on PostgreSQL 18 with invented accounts: a
test runs the SQL below from this file and then signs in (`NewCognitoPoolRunbookTests`). The first try was refused,
because the project owner cannot read the tables without `SET ROLE`. **Not rehearsed:** the Cognito half (steps 2 to 4).

**Why it matters.** The API finds a person's account by the token's `(issuer, subject)` in
`identity.external_identities` (`AccountService`), and an operator by the same pair in `platform_admin.operators`
(`PlatformService.FindActiveAsync`). A new pool has a new issuer (`https://cognito-idp.<region>.amazonaws.com/<pool id>`)
and gives every user a new `sub`. If nobody links them, the first sign-in creates a **new, empty account**: same email,
no memberships, no studios. The old account, with everything that belongs to it, is still there but unreachable.
`user_accounts.email` is not unique, so nothing stops this.

**When.** The pools of every environment that holds the pilot (dev, and later production) are `RETAIN` with deletion
protection (board #746, K1), so this is for a pool whose protection was turned off and that was then deleted, or one
rebuilt in a new account or region.

Cognito cannot export passwords or TOTP secrets: every user sets a new password and the owners enroll TOTP again.

1. **Keep sign-ins closed until the link is done.** A sign-in before step 5 makes the duplicate account. Prod:
   restricted mode or reserved concurrency 0 (as in "A real restore", step 1). Dev: tell the board.
2. **Deploy the new pool** (CDK, `IdentityStack`). The API and the gateway's authorizers read the new issuer and
   client ids from the deploy. Note the old issuer and the new issuer for each pool, customer and operator.
   A protected pool outlives its stack (`RETAIN`): after a deleted stack, a new deploy makes a **second** pool with the same
   name. Tell them apart by id, and if the old one is still there, import it (`cdk import`) instead of going on here.
3. **Create the users in the new pool** from the old pool's list if it still exists
   (`aws cognito-idp list-users`, paginated): **only** those with `UserStatus` `CONFIRMED` and `email_verified` true,
   because the command below marks every address as verified. If the pool does not exist, use the database's own list
   (`SELECT email FROM identity.user_accounts WHERE status = 'active' AND email_verified`). For each user, run
   `admin-create-user --username <email> --user-attributes Name=email,Value=<email> Name=email_verified,Value=true
   --message-action SUPPRESS`. Users then set a password through "forgot password", which needs the email sender
   (#304). The list holds personal data: keep it in a folder outside the repository and delete it at the end.
   Do the same in the operator pool for the rows of `platform_admin.operators`. On dev, the pre-sign-up trigger
   (the allow list, #97) lets `admin-create-user` through (`PreSignUp_AdminCreateUser`), so the list does not get in
   the way here.
4. **Read the new subjects:** `list-users` on each new pool, `email` and `sub` of each user, into two CSV files with
   those two columns and a header: `new-subjects.csv` and `new-operator-subjects.csv`.
5. **Link them, as the owner, in one transaction.** Use `psql`, started in the folder that holds the CSV files, and not
   the Neon SQL editor: the editor keeps pasted addresses in its query history. First set the four issuers and keep a
   copy of what the link changes. Do this **once**, before the first try, because a second run writes over the copy:

   ```text
   \set ON_ERROR_STOP on
   \set old_issuer 'https://cognito-idp.<region>.amazonaws.com/<old customer pool id>'
   \set new_issuer 'https://cognito-idp.<region>.amazonaws.com/<new customer pool id>'
   \set old_operator_issuer 'https://cognito-idp.<region>.amazonaws.com/<old operator pool id>'
   \set new_operator_issuer 'https://cognito-idp.<region>.amazonaws.com/<new operator pool id>'
   SET ROLE tempo_migrator;
   \copy (SELECT id, issuer, subject FROM identity.external_identities) TO 'identities-before.csv' CSV HEADER
   \copy (SELECT id, issuer, subject FROM platform_admin.operators) TO 'operators-before.csv' CSV HEADER
   RESET ROLE;
   ```

   The way back is to load a copy into a temporary table and set `issuer` and `subject` from it by `id`. Delete both
   copies with the other lists at the end. Then link:

   ```sql
   -- link: in psql, with the four issuers set as above.
   BEGIN;
   SET LOCAL ROLE tempo_migrator;   -- it owns the tables; the project owner may not read them
   CREATE TEMP TABLE new_subjects (email text NOT NULL, subject text NOT NULL) ON COMMIT DROP;
   CREATE TEMP TABLE new_operator_subjects (email text NOT NULL, subject text NOT NULL) ON COMMIT DROP;
   \copy new_subjects FROM 'new-subjects.csv' CSV HEADER
   \copy new_operator_subjects FROM 'new-operator-subjects.csv' CSV HEADER

   -- Only a verified email that belongs to exactly one account is linked.
   WITH single AS (
       SELECT lower(email) AS email, min(id::text)::uuid AS account_id
       FROM identity.user_accounts
       GROUP BY lower(email)
       HAVING count(*) = 1 AND bool_and(email_verified))
   UPDATE identity.external_identities AS ei
   SET issuer = :'new_issuer', subject = n.subject
   FROM single AS s
   JOIN new_subjects AS n ON lower(n.email) = s.email
   WHERE ei.user_account_id = s.account_id
     AND ei.issuer = :'old_issuer';

   UPDATE platform_admin.operators AS o
   SET issuer = :'new_operator_issuer', subject = n.subject, updated_at = now(), version = version + 1
   FROM new_operator_subjects AS n          -- the same two columns, from the operator pool
   WHERE lower(o.email) = lower(n.email)
     AND o.issuer = :'old_operator_issuer';

   -- Who did not link, and why (step 6).
   SELECT lower(coalesce(a.email, n.email)) AS email,
          count(DISTINCT a.id) AS accounts,
          bool_and(a.email_verified) AS verified,
          count(ei.id) FILTER (WHERE ei.issuer = :'old_issuer') AS still_old
   FROM new_subjects AS n
   FULL JOIN identity.user_accounts AS a ON lower(a.email) = lower(n.email)
   LEFT JOIN identity.external_identities AS ei ON ei.user_account_id = a.id
   GROUP BY 1
   HAVING count(a.id) = 0 OR count(ei.id) FILTER (WHERE ei.issuer = :'old_issuer') > 0
   ORDER BY 1;

   -- Operators who did not link.
   SELECT lower(o.email) AS operator, o.status
   FROM platform_admin.operators AS o
   WHERE o.issuer = :'old_operator_issuer'
   ORDER BY 1;
   ```

   Before `COMMIT`, compare. The first `UPDATE`'s row count plus the listed rows that were in the CSV must equal the
   number of users created in the customer pool in step 3. The second's must equal the number created in the operator
   pool. If either differs, `ROLLBACK`, find out why, and run it again. (On a second run, those already linked are in
   neither number.)
6. **Decide each row of the two lists** by hand. An operator on the second list is not in the operator CSV, or is there
   under another address: create the user (step 3), or correct the address, and link again. The people:
   - `accounts` 0: signed up in Cognito but never opened the app, so there is nothing to link. Fine.
   - `accounts` 1, `verified` true: not in the CSV. Create the user in the new pool (step 3) and link again. Someone who
     changed their address in Cognito since their last sign-in is here under the old one, and with `accounts` 0 under
     the new one.
   - `verified` false: nobody proved that this address is theirs. **Never link it**; the person signs up again, and a
     studio invites them.
   - `accounts` 2 or more: often one of them is an empty account from a sign-in before the link. This shows them:

   ```sql
   -- duplicates: the empty one is on the new issuer and was created after the new pool.
   BEGIN;
   SET LOCAL ROLE tempo_migrator;
   SELECT lower(a.email) AS email, a.id, a.created_at, ei.issuer
   FROM identity.user_accounts AS a
   LEFT JOIN identity.external_identities AS ei ON ei.user_account_id = a.id
   WHERE lower(a.email) IN (SELECT lower(email) FROM identity.user_accounts GROUP BY 1 HAVING count(*) > 1)
   ORDER BY 1, a.created_at;
   COMMIT;
   ```

     The next block removes the empty one, and then the link (step 5, without the copy) runs again. It removes nothing
     (`DELETE 0`) if the id is on the old issuer, if no account on the old issuer has the same address, or if the
     account belongs to a studio. If both accounts are on the old issuer, both are real: ask the person which one to
     keep.

   ```sql
   -- remove-duplicate: in psql, with the issuers set as above and \set duplicate_id '<the account's id>'
   BEGIN;
   SET LOCAL ROLE tempo_migrator;
   DELETE FROM identity.user_accounts AS a
   WHERE a.id = :'duplicate_id'
     AND NOT EXISTS (SELECT 1 FROM identity.external_identities AS ei WHERE ei.user_account_id = a.id AND ei.issuer = :'old_issuer')
     AND EXISTS (
         SELECT 1 FROM identity.user_accounts AS real
         JOIN identity.external_identities AS ei ON ei.user_account_id = real.id AND ei.issuer = :'old_issuer'
         WHERE lower(real.email) = lower(a.email))
     AND NOT EXISTS (SELECT 1 FROM organizations.memberships AS m WHERE m.user_account_id = a.id)
     AND NOT EXISTS (SELECT 1 FROM people.people AS p WHERE p.user_account_id = a.id);
   COMMIT;
   ```

   Linking by email is safe only because step 3 takes proven addresses and nothing else.
7. **Open sign-ins and check them.** Sign in as a test user: `GET /me` returns the old account id, and its
   studios and memberships are there. Then check one owner and one operator (`/api/v1/platform/...`). Write the
   counts into the incident note (step 7 of "A real restore").

## Beyond the window

- The 10-studio tripwire (ADR-0021, docs/26 section 10.2) emails the owner to move to hourly backups; on Neon that
  means the Launch plan (7-day window) or running "Restore from the daily dump"'s backup every hour.
- Neon's own storage is replicated inside the region; a region loss is outside this runbook.

## Related

- `docs/01_AWS_Infrastructure_LLD.md` section 28 (backup and recovery), ADR-0022 (Neon), ADR-0021 (tripwire)
- `docs/claude-memory/database-neon.md` (project ids, parameters, branch per developer)
- `tools/scripts/neon-restore-drill.mjs`, `tools/scripts/db-backup.mjs`, `tools/scripts/db-restore-drill.mjs`
