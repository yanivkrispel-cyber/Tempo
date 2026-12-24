-- Terms acceptance (docs/43 section 2, board #708 K1, decisions N-1 to N-4). Every login accepts Tempo's member terms
-- and privacy policy at one version string (TEMPO_TERMS_VERSION). One row per account and version; a new version asks
-- again. Stored: the account, the version and the time. No IP address and no user agent (data minimisation).
--   * The row belongs to the login: deleting the account (DELETE /me, 0022) removes it with ON DELETE CASCADE, which
--     row-level security does not apply to (N-4).
--   * The app role reads and inserts only the caller's own rows (app.user_account_id), as identity.user_accounts in
--     0040, and never updates or deletes one.
--   * Staff see when a person of their studio accepted through one SECURITY DEFINER function that reads the current
--     tenant from app.organization_id and only follows the person's own login link (people.people.user_account_id).
--   * The platform role gets nothing: no operator route reads acceptances.
-- RLS is enabled, not forced, as everywhere: the migrator owns the table and stays exempt.

CREATE TABLE identity.terms_acceptances (
    user_account_id uuid NOT NULL REFERENCES identity.user_accounts (id) ON DELETE CASCADE,
    version         text NOT NULL CHECK (length(version) BETWEEN 1 AND 64),
    accepted_at     timestamptz NOT NULL,
    PRIMARY KEY (user_account_id, version)
);

ALTER TABLE identity.terms_acceptances ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON identity.terms_acceptances TO $app_role$;

CREATE POLICY terms_acceptances_app ON identity.terms_acceptances TO $app_role$
USING (user_account_id = nullif(current_setting('app.user_account_id', true), '')::uuid)
WITH CHECK (user_account_id = nullif(current_setting('app.user_account_id', true), '')::uuid);

-- The person view and the person export (staff with people.view / people.export): the acceptances of the login linked
-- to one person of the current studio. A person of another studio, or one without a login, returns nothing.
CREATE FUNCTION identity.terms_acceptances_of_person(person_id uuid)
RETURNS TABLE (version text, accepted_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT t.version, t.accepted_at
    FROM people.people p
    JOIN identity.terms_acceptances t ON t.user_account_id = p.user_account_id
    WHERE p.organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
      AND p.id = terms_acceptances_of_person.person_id
    ORDER BY t.accepted_at
$$;

REVOKE ALL ON FUNCTION identity.terms_acceptances_of_person(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.terms_acceptances_of_person(uuid) TO $app_role$;
