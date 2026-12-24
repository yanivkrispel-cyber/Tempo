-- The studio's contact (docs/43 section 3, N-5, board #708 K2): how members reach the studio. Phones and WhatsApp are
-- E.164 (the API normalises them through libphonenumber, Israel by default), the email as people's emails are, the
-- address trimmed. NULL until the owner sets a field; the API never stores an empty string. 0045 is the terms
-- acceptance lane's.
--
-- Grants: tempo_app holds UPDATE on every table of the organizations schema (0002), so it writes these columns with
-- nothing more here. The platform role's table-wide read of organizations.organizations (0002) stays as before: SR-16
-- (0044) narrowed people, scheduling and notifications only, and no platform code selects the contact columns (none
-- uses SELECT *).
ALTER TABLE organizations.organizations
    ADD COLUMN contact_phone    text CHECK (length(contact_phone) <= 32),
    ADD COLUMN contact_whatsapp text CHECK (length(contact_whatsapp) <= 32),
    ADD COLUMN contact_email    text CHECK (length(contact_email) <= 254),
    ADD COLUMN contact_address  text CHECK (length(contact_address) <= 200);
