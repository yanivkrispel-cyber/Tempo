-- Closing the studio for a holiday or a break (docs/44_Studio_Closure.md section 6, board #746 K8).
-- Only adds: two tables and a nullable column, so the code before this migration runs on it unchanged.

CREATE TABLE scheduling.closures (
    organization_id  uuid NOT NULL,
    id               uuid NOT NULL,
    starts_on        date NOT NULL,                       -- local dates in the studio's time zone, both inclusive
    ends_on          date NOT NULL,
    title            text NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
    extend_passes    boolean NOT NULL,
    status           text NOT NULL CHECK (status IN ('active', 'undone')),
    -- What closing did, for the console.
    sessions         int NOT NULL CHECK (sessions >= 0),
    booked           int NOT NULL CHECK (booked >= 0),
    waitlisted       int NOT NULL CHECK (waitlisted >= 0),
    passes_extended  int NOT NULL DEFAULT 0 CHECK (passes_extended >= 0),
    created_by       uuid NOT NULL,                       -- the staff membership
    created_at       timestamptz NOT NULL,
    undone_by        uuid,
    undone_at        timestamptz,
    PRIMARY KEY (organization_id, id),
    FOREIGN KEY (organization_id) REFERENCES organizations.organizations (id),
    FOREIGN KEY (organization_id, created_by) REFERENCES organizations.memberships (organization_id, id),
    FOREIGN KEY (organization_id, undone_by) REFERENCES organizations.memberships (organization_id, id),
    CHECK (ends_on >= starts_on AND ends_on - starts_on < 60),
    CHECK ((status = 'undone') = (undone_at IS NOT NULL))
);
-- Two active closures never overlap: the service checks it under an advisory lock per studio.
CREATE INDEX ix_closures_active ON scheduling.closures (organization_id, starts_on) WHERE status = 'active';

-- Set only on a class that this closure cancelled, so an undo knows them.
ALTER TABLE scheduling.sessions ADD COLUMN closure_id uuid;
ALTER TABLE scheduling.sessions ADD CONSTRAINT sessions_closure_fkey
    FOREIGN KEY (organization_id, closure_id) REFERENCES scheduling.closures (organization_id, id);
ALTER TABLE scheduling.sessions ADD CONSTRAINT sessions_closure_cancelled CHECK (closure_id IS NULL OR status = 'cancelled');
CREATE INDEX ix_sessions_closure ON scheduling.sessions (organization_id, closure_id) WHERE closure_id IS NOT NULL;

-- How far each pass's end moved, so an undo takes back exactly that. No person id.
CREATE TABLE scheduling.closure_pass_extensions (
    organization_id  uuid NOT NULL,
    closure_id       uuid NOT NULL,
    pass_id          uuid NOT NULL,
    days             int NOT NULL CHECK (days BETWEEN 1 AND 120),
    PRIMARY KEY (organization_id, closure_id, pass_id),
    FOREIGN KEY (organization_id, closure_id) REFERENCES scheduling.closures (organization_id, id),
    FOREIGN KEY (organization_id, pass_id) REFERENCES scheduling.passes (organization_id, id)
);
CREATE INDEX ix_closure_pass_extensions_pass ON scheduling.closure_pass_extensions (organization_id, pass_id);

ALTER TABLE scheduling.closures ENABLE ROW LEVEL SECURITY;
CREATE POLICY closures_app ON scheduling.closures TO $app_role$
USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid)
WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid);
CREATE POLICY closures_platform ON scheduling.closures TO $platform_role$ USING (true);

ALTER TABLE scheduling.closure_pass_extensions ENABLE ROW LEVEL SECURITY;
CREATE POLICY closure_pass_extensions_app ON scheduling.closure_pass_extensions TO $app_role$
USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid)
WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON scheduling.closures TO $app_role$;
GRANT SELECT, INSERT ON scheduling.closure_pass_extensions TO $app_role$;
-- The daily job creates weekly classes and respects closures; it needs no more than this (SR-16, 0044).
GRANT SELECT (organization_id, id, starts_on, ends_on, status) ON scheduling.closures TO $platform_role$;
