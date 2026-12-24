# Terms acceptance, the studio's contact and the whole-studio export

> **Status:** accepted as defaults on board #708 (NIGHT-PLAN-26, 2026-12-24), decisions N-1 to N-7. Kris can reverse
> any of them. The legal wording stays a draft until the lawyer's session (`docs/legal/`).
> **Related:** `docs/legal/consents.md` (consent 12, consent 1), `docs/legal/questions-for-lawyer.md` (question 20 and
> the new questions in section 5 here), docs/41 (the export proposal), docs/27 section 4.7 (one person's export).

## 1. Why

`docs/runbooks/pilot-readiness.md` lists three gaps that code can close before a first studio: no member ever accepts
the terms (consent 12), the member app shows no studio contact (O4 of board #584), and nothing hands a leaving studio
its data although the pilot offer promises it (docs/41). This note fixes the data, the routes and the rules for all
three. The contract rows are in `contracts/openapi/tempo-api.v1.yaml`, marked `x-tempo-planned` until built.

## 2. Terms acceptance (N-1 to N-4)

- **What is accepted.** Tempo's member terms (`docs/legal/terms-members.md`) and privacy policy
  (`docs/legal/privacy-policy.md`), together, at one version string. The version comes from config,
  `TEMPO_TERMS_VERSION`, first value `2026-12-draft-1`. Changing it asks every account again.
- **Who.** Every login, in both apps: members, staff and owners (N-2). The studio as a second party to the terms waits
  for the lawyer (question 20). The studio agreement (`studio-pilot-agreement.md`) is signed outside the app.
- **Data (migration 0045).** `identity.terms_acceptances (user_account_id, version, accepted_at)`, primary key
  `(user_account_id, version)`, `ON DELETE CASCADE` from `identity.user_accounts`. No IP address and no user agent
  (data minimisation). Row-level security as in 0040: the app role sees and inserts only the caller's own rows, and
  never updates or deletes one. The owner's read goes through a `SECURITY DEFINER` function that returns
  `accepted_at` only for accounts with a membership in the caller's studio.
- **Routes.** `Me.terms` (`TermsStatus`: `currentVersion`, `accepted`, `acceptedAt`) on `POST /session` and
  `GET /me`; `POST /me/terms/accept` with the exact current version (409 `terms.version_mismatch` otherwise, the same
  version twice is a 200 no-op). The person view (`PersonDetail.termsAcceptedAt`) shows the owner when the person's
  login accepted the current version. The audit records `terms.accepted` with the version, no other content.
- **The gate is the apps' job.** The API does not refuse other routes before acceptance: one place to change it, and
  no lock-out if the config is wrong. The apps open nothing but the terms screen, sign-out and the two documents until
  `terms.accepted` is true.
- **Text.** The apps render the user-facing parts of the two documents at build, as the console does with
  `docs/pilot/faq.md`, so the lawyer's wording ships with the next app deploy (N-3). No "draft" banner on the screen;
  the version string says draft.
- **Export and erase.** The person's export carries the account's acceptances while the login exists. Deleting the
  login (`DELETE /me`) removes them with the account (N-4). Erasing a person in a studio leaves the account's rows
  alone: they belong to the login, not to the studio's record.

## 3. The studio's contact (N-5)

- **Data (migration 0046).** Four nullable columns on `organizations.organizations`: `contact_phone`,
  `contact_whatsapp` (both E.164 through libphonenumber, region IL by default), `contact_email` (254), and
  `contact_address` (200). Checked lengths in the table.
- **Routes.** `Organization.contact` (`StudioContact`) on `GET /organizations/{id}`, which every member may read
  (`organization.view`); `PATCH /organizations/{id}` takes `contact` and replaces it whole (`organization.settings.manage`,
  owner and admin). A null or empty field clears it. 400 `contact.<field>.invalid`.
- **Not on the public studio page** tonight. The member app shows a "יצירת קשר עם הסטודיו" card with `tel:`,
  `https://wa.me/<digits>`, `mailto:` and the address, and hides it when every field is empty.

## 4. The whole-studio export (N-6)

docs/41 sections 2 to 5 as proposed, with Kris's section 7 answered by the defaults:

1. The file list of docs/41 section 2: `people.csv`, `notes.csv`, `passes.csv`, `products.csv`, `classes.csv`,
   `sessions.csv`, `bookings.csv`, `README.txt` (Hebrew). Health declarations, audit logs, tokens, sign-in identifiers,
   internal ids and pictures are left out. A per-export row id links the files.
2. Operator-run: `POST /api/v1/platform/organizations/{organizationId}/export` (operator token, a recent sign-in as for
   studio removal), and `tools/scripts/studio-export.mjs` through `operator-token.mjs`. No owner button yet.
3. Not a hard condition of removal; the removal runbook gets "offer the export first" as a step.
4. The pilot terms' wording on the export goes to the lawyer.

- **One consistent read:** a single repeatable-read, read-only transaction on the platform role. The platform role's
  grants stay read-only (0044); any extra read it needs is listed in the migration or a `SECURITY DEFINER` function, with
  its reason.
- **CSV:** UTF-8 with a BOM, RFC 4180 quoting, and one writer that prefixes `'` to a cell starting with `=`, `+`, `-`,
  `@`, a tab or a carriage return (docs/34 section 6). Numbers and dates are written from typed columns, so a real
  negative balance is not escaped.
- **Delivery:** the zip streams back in the response and is never stored ($0, ADR-0021). The audit records
  `organization.exported` with the row counts only.
- **Tests:** the writer with every leading character, Hebrew, commas, quotes and line breaks; an integration test with
  two studios where the export of one holds nothing of the other; a live check on an `e2e-n26-` studio on dev.

## 5. New questions for the lawyer

Added to `docs/legal/questions-for-lawyer.md`:

- Is a record of account, version and time enough proof of acceptance, without an IP address?
- When a member deletes their login, may the record of their acceptance go with it, or must it be kept?
- May a studio receive its members' declarations in a whole-studio export (docs/41 section 6)? Until answered, no.

## 6. Steps

| Step | What | Lane |
|---|---|---|
| C | This note and the contract rows | [L] |
| K1 | Terms: migration 0045, the routes, the owner's read, export | [L] |
| K2 | Contact: migration 0046, the routes | [L] |
| K3 | Export: writer, route, script, live check | [L] |
| A1 | The terms screens in both apps | [A] |
| A2 | The contact card in the console settings and the member app | [A] |
