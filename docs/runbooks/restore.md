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
5. **Switch the environment to it.** The runtime reads the connection through SSM
   (`/tempo/<env>/db/neon-connection-string`, docs/claude-memory/database-neon.md) and the role passwords stay the
   same on a branch (Neon copies roles). Write the new branch's direct endpoint URI into the parameter (a human
   writes secrets), then redeploy or wait for the next cold start of the API, worker and migrator functions.
6. **Make it the default.** In the Neon console set the restored branch as the project's default and rename the
   old `production` to `production-before-<date>`; delete it once nobody needs it (storage).
7. **Write it down.** An incident note in `docs/claude-memory/project-status.md` with the restore point, what was
   lost (the rows after it), and why.

Rows written after the restore point are gone; the audit log on the old branch still has them, which is why the old
branch is renamed and kept for a while rather than deleted.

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

**When.** Production's pools are `RETAIN` with deletion protection, so this is for a pool that was deleted by hand,
rebuilt in a new account or region, or for dev (its pools are `DESTROY`).

Cognito cannot export passwords or TOTP secrets: every user sets a new password and the owners enroll TOTP again.

1. **Keep sign-ins closed until the link is done.** A sign-in before step 5 makes the duplicate account. Prod:
   restricted mode or reserved concurrency 0 (as in "A real restore", step 1). Dev: tell the board.
2. **Deploy the new pool** (CDK, `IdentityStack`). The API and the gateway's authorizers read the new issuer and
   client ids from the deploy. Note the old issuer and the new issuer for each pool, customer and operator.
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
4. **Read the new subjects:** `list-users` on the new pool, `email` and `sub` of each user, into a two-column CSV.
5. **Link them, as the owner, in one transaction** (Neon SQL editor or `psql`). Load the CSV into a temporary
   table, then run:

   ```sql
   -- link: psql: \set old_issuer 'https://cognito-idp.<region>.amazonaws.com/<old pool id>' and the same for
   -- new_issuer, old_operator_issuer and new_operator_issuer (the Neon SQL editor: paste the values in place).
   BEGIN;
   SET LOCAL ROLE tempo_migrator;   -- it owns the tables; the project owner may not read them
   CREATE TEMP TABLE new_subjects (email text NOT NULL, subject text NOT NULL) ON COMMIT DROP;
   CREATE TEMP TABLE new_operator_subjects (email text NOT NULL, subject text NOT NULL) ON COMMIT DROP;
   -- \copy new_subjects FROM 'new-subjects.csv' CSV HEADER   (psql), or INSERT the rows; the same for operators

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
   ```

   Before `COMMIT`, compare. The first `UPDATE`'s row count plus the listed rows that were in the CSV must equal the
   number of users created in the customer pool in step 3. The second's must equal the number created in the operator
   pool. If either differs, `ROLLBACK`, find out why, and run it again.
6. **Decide each row of the list** by hand:
   - `accounts` 0: signed up in Cognito but never opened the app, so there is nothing to link. Fine.
   - `accounts` 1, `verified` true: not in the CSV. Create the user in the new pool (step 3) and link again.
   - `verified` false: nobody proved that this address is theirs. **Never link it**; the person signs up again, and a
     studio invites them.
   - `accounts` 2 or more: often one of them is an empty account from a sign-in before the link. This removes it, and
     removes nothing if it belongs to a studio. Then run step 5 again. If both are real, ask the person.

   ```sql
   -- remove-duplicate: psql: \set duplicate_id '<the account's id>'
   BEGIN;
   SET LOCAL ROLE tempo_migrator;
   DELETE FROM identity.user_accounts AS a
   WHERE a.id = :'duplicate_id'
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
  means the Launch plan (7-day window) or a scheduled `pg_dump` to S3 (a Lambda inside the free tier, part two of
  this runbook when the first paying studio arrives).
- Neon's own storage is replicated inside the region; a region loss is outside this runbook.

## Related

- `docs/01_AWS_Infrastructure_LLD.md` section 28 (backup and recovery), ADR-0022 (Neon), ADR-0021 (tripwire)
- `docs/claude-memory/database-neon.md` (project ids, parameters, branch per developer)
- `tools/scripts/neon-restore-drill.mjs`
