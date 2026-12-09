-- SR-15 (#565, board #667 K3, default D-2).
--
-- 1. memberships_app (0002) was one FOR ALL policy whose USING clause also showed the caller's own memberships in
--    every studio, so a DELETE in a tenant without an organization predicate could reach them. It becomes one
--    policy per command:
--    - SELECT: the current tenant, or the caller's own memberships (GET /me), as before.
--    - INSERT: the current tenant only, as before.
--    - UPDATE: the same rows as SELECT, because DELETE /me locks the caller's memberships in every studio with
--      SELECT ... FOR UPDATE before it changes each one inside its own tenant (AccountDeletionService), and a row
--      lock needs the UPDATE policy. The check keeps every new row in the current tenant, so a change to an own
--      membership in another studio fails instead of landing.
--    - DELETE: the current tenant only. The code deletes no membership; the account's own rows go through the
--      foreign keys of 0022, which row-level security does not filter.
-- 2. tempo_app had UPDATE on every column of people.health_declarations (0018). A signed declaration is never
--    rewritten: the code only supersedes one, records the medical approval, and moves a declaration to the
--    surviving person of a merge (HealthDeclarationService, PersonLifecycleService). UPDATE is now granted on
--    those four columns only.

DROP POLICY memberships_app ON organizations.memberships;

CREATE POLICY memberships_app_select ON organizations.memberships FOR SELECT TO $app_role$
USING (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    OR user_account_id = nullif(current_setting('app.user_account_id', true), '')::uuid
);

CREATE POLICY memberships_app_insert ON organizations.memberships FOR INSERT TO $app_role$
WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid);

CREATE POLICY memberships_app_update ON organizations.memberships FOR UPDATE TO $app_role$
USING (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    OR user_account_id = nullif(current_setting('app.user_account_id', true), '')::uuid
)
WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid);

CREATE POLICY memberships_app_delete ON organizations.memberships FOR DELETE TO $app_role$
USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid);

REVOKE UPDATE ON people.health_declarations FROM $app_role$;
GRANT UPDATE (superseded_at, medical_approval_on, medical_approval_by, person_id) ON people.health_declarations TO $app_role$;
