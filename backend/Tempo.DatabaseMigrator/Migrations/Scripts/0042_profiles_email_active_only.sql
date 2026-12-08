-- #631 (board #651, EV-5): find_account_profiles still returns every account it returned in 0040 (the caller, and
-- accounts with a membership in any status in the current tenant), so a removed or suspended member keeps their name
-- in the member list and the audit log. Their email now comes back only while the studio may still write to them:
-- the caller's own account, or a membership in this tenant that is invited or active. Otherwise email is NULL.
-- Same signature and result, so CREATE OR REPLACE keeps 0040's owner, REVOKE and GRANT.
CREATE OR REPLACE FUNCTION identity.find_account_profiles(ids uuid[])
RETURNS TABLE (id uuid, email text, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT a.id,
           CASE
               WHEN a.id = nullif(current_setting('app.user_account_id', true), '')::uuid
                 OR EXISTS (
                     SELECT 1
                     FROM organizations.memberships m
                     WHERE m.organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
                       AND m.user_account_id = a.id
                       AND m.status IN ('invited', 'active')
                 )
               THEN a.email
           END AS email,
           a.display_name
    FROM identity.user_accounts a
    WHERE a.id = ANY (find_account_profiles.ids)
      AND (
          a.id = nullif(current_setting('app.user_account_id', true), '')::uuid
          OR EXISTS (
              SELECT 1
              FROM organizations.memberships m
              WHERE m.organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
                AND m.user_account_id = a.id
          )
      )
$$;
