# Runbook: going back after a bad deploy

Written on 2026-12-25 (board #746, K4). Rehearsed on dev the same day: 15 minutes from pushing the
revert to a healthy dev, see the table at the end. Damaged data is another matter: `restore.md`. An incident's other
steps: `incidents.md`.

## Which way back

| What is broken | First step | Then |
|---|---|---|
| Only an app (the API answers) | Cloudflare Pages: the project's Deployments list, "Rollback" on the last good one; seconds | Revert on `main` |
| The API or the worker | Revert on `main` (below) | Watch the deploy's smoke test |
| Data was written wrong | Stop the writes, `restore.md` step 1 | `restore.md`, "A real restore" |
| The migration itself failed | Nothing to undo: the scripts of one deploy run in one transaction, so none was applied. But the new API is live on the old schema, and the web apps were not published, so they are still the old ones | Revert, or a fixed migration, at once |

If a small fix is ready and understood, a fix forward goes through the same gate and takes as long as a revert.

## The revert

1. On an up-to-date `main`: `git switch -c revert/<name>`, then `git revert <the squash commit>`. If the merge added a
   migration, **put its script back** (`git checkout HEAD~1 -- <the .sql file>`, commit): see "Migrations".
2. Push and open the PR. The gate runs as for any PR.
3. Merge when it is green. A merge to `main` deploys, unless it changed only `docs/**`, `*.md` and `.claude/**`.
4. Check that the deploy's smoke tests passed, then look at the thing that was broken.

How long, from the runs of the days before (2026-12-24 and 25):

| Step | Time |
|---|---|
| The PR gate, for a change in code | 9 to 16 minutes |
| The deploy: packages and synth 2 min, AWS and the migration 2.6 min, the apps 1.3 min | about 6 minutes |
| **From the push to a healthy dev** | **15 to 22 minutes**, plus the merge |

## Migrations

**They only go forward.** There is no "down" script, and a revert does not undo one. After a revert, the old code runs on
the new schema. The deploy also publishes the code before it runs the migration, so for a minute or two the new code
runs on the old schema. A migration has to survive both.

- **Safe:** a new table, a new nullable column, a new column with a default, a new index, a wider CHECK.
- **Not safe in one release:** `DROP COLUMN`, `DROP TABLE`, `RENAME`, a new type, `SET NOT NULL`, a new `NOT NULL` column
  without a default. Do it in two: the first release stops using the old shape, and a later one removes it, once nobody
  would go back past the first.
- **Never delete or edit a script that ran.** The journal remembers it by name, so an edited one does not run again, and
  a new database would come out different.
- To undo a schema change, write a new migration.

### The check

```text
node tools/scripts/migration-compat-check.mjs
```

It reads the migrations this branch adds and fails on the unsafe changes above. When one is intended, write why the old
code can live with it above the statement, and the check lists it and passes:

```sql
-- compat: no released code has read this column since #373
ALTER TABLE people.people DROP COLUMN checkin_secret;
```

- Run it before `READY` on every PR with a migration; the reviewer runs it too.
- CI runs the same check in the tool tests, for every script after 0046, **but only on a PR that touches `tools/` or
  `infrastructure/`**. A PR with only a migration does not get it, until the workflow's filter includes the migrations
  folder.
- The reason goes on a line of its own above the statement, and covers that statement only.
- It reads text. It does not see `DROP VIEW`, `DROP SCHEMA`, `DROP TYPE`, `DROP FUNCTION`, `SET SCHEMA`, a tighter CHECK or
  a new constraint, a `REVOKE`, a changed row-level security policy, or SQL built as a string in a `DO` block.

## When to merge

- **Until the first studio is in:** all day.
- **Once a studio is in:** no merge that deploys between 05:00Z and 19:00Z on the days it has classes, unless it is a fix.
  Merges of docs only do not deploy and are free.
- Merge one deploying PR at a time, and wait for its smoke test, so it is clear which one to revert.

## Rehearsal

| | Merged | Deploy done | Time |
|---|---|---|---|
| The harmless change (#759) | 22:22:52 | 22:29:45 | 6 min 53 s |
| Its revert (#770) | 22:39:00 | 22:45:01 | 6 min 1 s |

2026-12-25, UTC. "Deploy done" is the last step, the web apps; the API's smoke test passed about a minute earlier.

- **From pushing the revert (22:30:04) to the end of its deploy: 15 minutes.** The checks took 8 of them, the wait for
  the merge 1, the deploy 6.
- **A real one takes longer.** The revert was written while the first deploy ran, so finding the fault and the commit
  is not in these numbers. It changed only the API, so CI skipped the tests of the apps and the infrastructure; a change
  there waits for more checks.
- After the revert, the code was identical to the code before the change (`git diff` was empty) and the smoke tests
  passed.
