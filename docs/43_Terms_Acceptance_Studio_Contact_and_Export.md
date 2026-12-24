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
  never updates or deletes one. Staff read a person's acceptances through the `SECURITY DEFINER` function
  `identity.terms_acceptances_of_person(person_id)`, which reads the tenant from `app.organization_id` and follows only
  that person's own login link (`people.people.user_account_id` in the current studio). A person of another studio,
  or one without a login, returns nothing. The acceptance belongs to the login, so a studio can see that a member
  accepted before joining it (through another studio): a small, accepted disclosure of a time, not of the studio.
- **Routes.** `Me.terms` (`TermsStatus`: `currentVersion`, `accepted`, `acceptedAt`) on `POST /session` and
  `GET /me`; `POST /me/terms/accept` with the exact current version (409 `terms.version_mismatch` otherwise, the same
  version twice is a 200 no-op). The person view (`PersonDetail.termsAcceptedAt`) shows the owner when the person's
  login accepted the current version; staff with `people.view` see it (owner, admin and staff). The audit records `terms.accepted` with the version, no other content.
- **The gate is the apps' job.** The API does not refuse other routes before acceptance: one place to change it, and
  no lock-out if the config is wrong. The apps open nothing but the terms screen, sign-out and the two documents until
  `terms.accepted` is true.
- **Text.** The apps render the user-facing parts of the two documents at build, as the console does with
  `docs/pilot/faq.md`, so the lawyer's wording ships with the next app deploy (N-3). No "draft" banner on the screen;
  the version string says draft.
- **Export and erase.** The person's export carries the account's acceptances while the login exists. Deleting the
  login (`DELETE /me`) removes them with the account (N-4). The audit event `terms.accepted` stays, as every audit
  event does: it holds the deleted account's id and the version, no name or email. A person who left the studio but
  whose record keeps the login link still shows the date to staff, like the rest of that record. Erasing a person in a studio leaves the account's rows
  alone: they belong to the login, not to the studio's record.

## 3. The studio's contact (N-5)

- **Data (migration 0046).** Four nullable columns on `organizations.organizations`: `contact_phone`,
  `contact_whatsapp` (both E.164 through libphonenumber, region IL by default), `contact_email` (254), and
  `contact_address` (200). Checked lengths in the table. The platform role's table-wide read of
  `organizations.organizations` (0002) stays as before; no platform code selects the contact columns.
- **Routes.** `Organization.contact` (`StudioContact`) on `GET /organizations/{id}`, which every member may read
  (`organization.view`); `PATCH /organizations/{id}` takes `contact` and replaces it whole (`organization.settings.manage`,
  owner and admin). Send all four keys; null clears a field. A missing key is 400 `contact.<field>.required`; an empty
  string or an invalid value is 400 `contact.<field>.invalid`. `"contact": null` (or no `contact`) leaves the contact
  as it is. The address is one line: control characters and the bidi controls U+202A to U+202E and U+2066 to U+2069
  are refused. WhatsApp must be a mobile number (libphonenumber `MOBILE` or `FIXED_LINE_OR_MOBILE`); the phone may be
  any valid number.
- **Not on the public studio page** tonight. The member app shows a "יצירת קשר עם הסטודיו" card with `tel:`,
  `https://wa.me/<digits>`, `mailto:` and the address, and hides it when every field is empty.

## 4. The whole-studio export (N-6)

docs/41 sections 2 to 4 as proposed, section 5 with one change (delivery, below), and Kris's section 7 answered by the
defaults:

1. The file list of docs/41 section 2: `people.csv`, `notes.csv`, `passes.csv`, `products.csv`, `classes.csv`,
   `sessions.csv`, `bookings.csv`, `README.txt` (Hebrew). Health declarations, audit logs, tokens, sign-in identifiers,
   internal ids and pictures are left out. A per-export row id links the files.
2. Operator-run: `POST /api/v1/platform/organizations/{organizationId}/export` (operator token, a recent sign-in as for
   studio removal), and `tools/scripts/studio-export.mjs` through `operator-token.mjs`. No owner button yet.
3. Not a hard condition of removal; the removal runbook gets "offer the export first" as a step.
4. The pilot terms' wording on the export goes to the lawyer.

- **One consistent read, inside one studio:** a single repeatable-read, read-only transaction as the **application
  role scoped to the target studio** (`app.organization_id`), so the tenant policies of every table keep the export
  inside that studio. The platform role gains no read: SR-16 (0044) removed its reads of names, contacts, consents,
  tags, notes and products on purpose, and its policies are `USING (true)`, so any grant there would be cross-tenant.
  SR-16 stays. As built (#713): every table the export reads has the tenant policy
  `organization_id = app.organization_id`, and the self clauses match only `app.user_account_id`, which the export
  leaves empty, so no table needs a `SECURITY DEFINER` function and there is no migration. Every query filters by the
  studio's id as well. The platform role only writes the audit row, after the read.
- **Size ceiling:** a zip over 4,000,000 bytes is refused with 413 `export.too_large` and no audit row. The response of
  the API Lambda is at most 6 MB and goes base64, so about 4.5 MB of zip is the most that fits. A bigger studio is
  exported in parts, a later step that is not built.
- **CSV:** UTF-8 with a BOM, RFC 4180 quoting, and one writer that prefixes `'` to a cell starting with `=`, `+`, `-`,
  `@`, a tab or a carriage return (docs/34 section 6). Numbers and dates are written from typed columns, so a real
  negative balance is not escaped.
- **Delivery (a change from docs/41 section 5):** the zip streams back to the operator in the response and Tempo never
  stores it ($0, ADR-0021). The operator sends it only to the studio owner's email on record and deletes the local copy
  within 24 hours; the removal runbook says so. A short-lived link to the owner is the later step with the owner's
  button. The audit records `organization.exported` with the row counts only.
- **Tests:** the writer with every leading character, Hebrew, commas, quotes and line breaks; an integration test with
  two studios where the export of one holds nothing of the other; a live check on an `e2e-n26-` studio on dev.

## 5. New questions for the lawyer

Added to `docs/legal/questions-for-lawyer.md`:

- Is a record of account, version and time enough proof of acceptance, without an IP address?
- When a member deletes their login, may the record of their acceptance go with it, or must it be kept?
- May a studio receive its members' declarations in a whole-studio export (docs/41 section 6)? Until answered, no.
- Is it enough that the operator sends the export file to the owner's email on record and deletes the copy within a day?

## 6. Steps

| Step | What | Lane |
|---|---|---|
| C | This note and the contract rows | [L] |
| K1 | Terms: migration 0045, the routes, the owner's read, export | [L] |
| K2 | Contact: migration 0046, the routes | [L] |
| K3 | Export: writer, route, script, live check | [L] |
| A1 | The terms screens in both apps | [A] |
| A2 | The contact card in the console settings and the member app | [A] |
