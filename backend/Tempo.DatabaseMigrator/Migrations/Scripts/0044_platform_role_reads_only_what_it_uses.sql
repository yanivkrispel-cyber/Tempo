-- SR-16 (#565, board #667 K4, default D-3).
--
-- tempo_platform had SELECT on every table of people, scheduling and notifications (0005, 0010, 0011, 0014, 0018,
-- 0025), with USING (true) policies, and it runs in the API Lambda, which holds the health key. It now reads only
-- what the code that runs as it reads (DatabaseRole.Platform): the retention job, the hourly backup tripwire, the
-- reminder, delivery and daily scheduling jobs (with NotificationTexts, NotificationRequests and the timetable's
-- materialize), the public studio directory and the operator console.
--
-- - people.people: the columns the reminders and the notification texts read, no names, birth date, account or
--   check-in secret.
-- - people.health_declarations: superseded_at only, which the retention DELETE filters on (H-8). No answers, names
--   or status.
-- - No read at all of the people tables no platform code reads, nor of scheduling.pass_products,
--   scheduling.pass_uses, notifications.session_messages and notifications.preference_versions.
-- Writes are unchanged. The USING (true) policies stay: with no SELECT grant they open nothing.

REVOKE SELECT ON people.people FROM $platform_role$;
GRANT SELECT (organization_id, id, status, membership_id, display_name) ON people.people TO $platform_role$;

REVOKE SELECT ON people.health_declarations FROM $platform_role$;
GRANT SELECT (superseded_at) ON people.health_declarations TO $platform_role$;

REVOKE SELECT ON
    people.contact_points,
    people.consents,
    people.person_relationships,
    people.duplicate_candidates,
    people.tags,
    people.person_tags,
    people.person_notes,
    scheduling.pass_products,
    scheduling.pass_uses,
    notifications.session_messages,
    notifications.preference_versions
FROM $platform_role$;
