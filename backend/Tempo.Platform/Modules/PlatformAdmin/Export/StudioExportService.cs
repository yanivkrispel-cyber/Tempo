using System.Globalization;
using System.IO.Compression;
using System.Text;
using Npgsql;
using Tempo.Platform.BuildingBlocks.Errors;
using Tempo.Platform.BuildingBlocks.Persistence;
using Tempo.Platform.BuildingBlocks.Tenancy;
using Tempo.Platform.Modules.Audit;

namespace Tempo.Platform.Modules.PlatformAdmin.Export;

/// <summary>The archive and what the response says about it; the counts go to the audit row too, never the content.</summary>
public sealed record StudioExportFile(string Slug, DateOnly LocalDate, byte[] Zip, IReadOnlyDictionary<string, int> Counts)
{
    public string FileName => $"tempo-export-{Slug}-{LocalDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)}.zip";
}

/// <summary>
/// The whole-studio export (docs/41 sections 2 to 5, docs/43 section 4, N-6): one zip of CSV files and a Hebrew
/// README for one studio, for the operator to hand to the studio's owner when it leaves. Not stored anywhere.
/// </summary>
public interface IStudioExportService
{
    /// <summary>404 `organization.not_found` for an unknown studio. Audits `organization.exported` with the row counts.</summary>
    Task<StudioExportFile> ExportAsync(OperatorContext caller, Guid organizationId, CancellationToken cancellationToken);
}

/// <summary>
/// The read runs as the APPLICATION role in one REPEATABLE READ, READ ONLY transaction whose tenant is the studio
/// (`app.organization_id`) and whose account is none. Every table read here has the tenant policy
/// `organization_id = app.organization_id`; the self clauses of `people.people`, `organizations.memberships` and
/// `organizations.organizations` match only `app.user_account_id`, which is empty. So row-level security keeps the
/// whole read inside the one studio, and every query filters by the studio's id as well. The platform role's reads stay
/// as SR-16 (migration 0044) left them: it only writes the audit row, after the read.
///
/// Rows link by an id of this export (P1, PR1, PA1, C1, S1, B1), never Tempo's ids. Health declarations, the audit log,
/// tokens, sign-in identifiers and pictures are left out (docs/41 section 2).
/// </summary>
public sealed class StudioExportService(IDataSourceProvider dataSources, TimeProvider? clock = null, int maxZipBytes = StudioExportService.MaxZipBytes) : IStudioExportService
{
    /// <summary>
    /// The largest zip the API returns. The API Lambda answers at most 6 MB and the body goes base64 (4 bytes for 3), so
    /// about 4.5 MB of zip fits; 4,000,000 leaves room for the headers. A bigger studio is exported in parts, later.
    /// </summary>
    public const int MaxZipBytes = 4_000_000;

    private static readonly (string Purpose, string Channel)[] ConsentColumns =
        [("marketing", "email"), ("marketing", "push"), ("marketing", "whatsapp"), ("reminders", "email"), ("reminders", "push"), ("reminders", "whatsapp")];

    public async Task<StudioExportFile> ExportAsync(OperatorContext caller, Guid organizationId, CancellationToken cancellationToken)
    {
        var now = (clock ?? TimeProvider.System).GetUtcNow();
        Studio studio;
        var files = new List<(string Name, CsvWriter Csv)>();
        await using (var unitOfWork = await UnitOfWork.BeginReadOnlySnapshotAsync(dataSources, DatabaseRole.Application, null, organizationId, cancellationToken))
        {
            studio = await StudioAsync(unitOfWork, organizationId, cancellationToken);
            var reader = new Reader(unitOfWork, organizationId, studio.Zone, cancellationToken);
            var people = await reader.PeopleAsync();
            files.Add(("people", people.Csv));
            files.Add(("notes", await reader.NotesAsync(people)));
            var products = await reader.ProductsAsync();
            files.Add(("passes", await reader.PassesAsync(people, products.Ids)));
            files.Add(("products", products.Csv));
            var classes = await reader.ClassesAsync();
            files.Add(("classes", classes.Csv));
            var sessions = await reader.SessionsAsync(classes.Ids);
            files.Add(("sessions", sessions.Csv));
            files.Add(("bookings", await reader.BookingsAsync(people, sessions.Ids)));
        }

        var counts = files.ToDictionary(f => f.Name, f => f.Csv.Count, StringComparer.Ordinal);
        var local = TimeZoneInfo.ConvertTime(now, studio.Zone);
        var zip = Zip(files, Readme(studio, local, counts));
        if (zip.Length > maxZipBytes)
        {
            // Nothing leaves, so nothing is audited as exported.
            throw new DomainRuleViolationException(ViolationKind.PayloadTooLarge, "export.too_large", "The studio's export is too large to send in one piece.");
        }

        await using (var unitOfWork = await UnitOfWork.BeginAsync(dataSources, DatabaseRole.Platform, null, null, cancellationToken))
        {
            await AuditWriter.WriteAsync(
                unitOfWork,
                new AuditEvent(organizationId, "operator", caller.OperatorId, "organization.exported", "organization", organizationId, caller.CorrelationId, new { counts }),
                cancellationToken);
            await unitOfWork.CommitAsync(cancellationToken);
        }

        return new StudioExportFile(studio.Slug, DateOnly.FromDateTime(local.DateTime), zip, counts);
    }

    /// <summary>The studio's own contact (docs/43 section 3) goes back with it, in README.txt.</summary>
    private sealed record Studio(string Slug, string Name, string ZoneId, TimeZoneInfo Zone, string?[] Contact);

    private static async Task<Studio> StudioAsync(UnitOfWork unitOfWork, Guid organizationId, CancellationToken cancellationToken)
    {
        await using var command = unitOfWork.Command(
            "SELECT slug, display_name, time_zone, contact_phone, contact_whatsapp, contact_email, contact_address FROM organizations.organizations WHERE id = $1",
            organizationId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            throw new DomainRuleViolationException(ViolationKind.NotFound, "organization.not_found", "Studio not found.");
        }

        var zoneId = reader.GetString(2);
        TimeZoneInfo zone;
        try
        {
            zone = TimeZoneInfo.FindSystemTimeZoneById(zoneId);
        }
        catch (Exception e) when (e is TimeZoneNotFoundException or InvalidTimeZoneException)
        {
            zoneId = "UTC";
            zone = TimeZoneInfo.Utc;
        }

        string?[] contact = [.. Enumerable.Range(3, 4).Select(i => reader.IsDBNull(i) ? null : reader.GetString(i))];
        return new Studio(reader.GetString(0), reader.GetString(1), zoneId, zone, contact);
    }

    private sealed record Linked(CsvWriter Csv, Dictionary<Guid, string> Ids, Dictionary<Guid, string>? Names = null);

    /// <summary>The queries, one per file, each filtered by the studio's id on top of row-level security.</summary>
    private sealed class Reader(UnitOfWork unitOfWork, Guid organizationId, TimeZoneInfo zone, CancellationToken cancellationToken)
    {
        public async Task<Linked> PeopleAsync()
        {
            var consents = new Dictionary<(Guid, string, string), string>();
            await using (var command = unitOfWork.Command(
                """
                SELECT DISTINCT ON (person_id, purpose, channel) person_id, purpose, channel, state
                FROM people.consents
                WHERE organization_id = $1
                ORDER BY person_id, purpose, channel, occurred_at DESC, id DESC
                """,
                organizationId))
            await using (var reader = await command.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    consents[(reader.GetGuid(0), reader.GetString(1), reader.GetString(2))] = reader.GetString(3);
                }
            }

            var csv = new CsvWriter(
                "row_id", "display_name", "given_name", "family_name", "birth_date", "status", "role", "membership_status", "source",
                "has_app_login", "email", "phone", "other_contacts", "tags",
                "marketing_email", "marketing_push", "marketing_whatsapp", "reminders_email", "reminders_push", "reminders_whatsapp",
                "merged_into_row_id", "created_at");
            var ids = new Dictionary<Guid, string>();
            var names = new Dictionary<Guid, string>();
            var rows = new List<object?[]>();
            var mergedInto = new List<Guid?>();
            await using (var command = unitOfWork.Command(
                """
                SELECT p.id, p.display_name, p.given_name, p.family_name, p.birth_date, p.status, m.role, m.status, p.source,
                       p.user_account_id IS NOT NULL,
                       (SELECT c.value FROM people.contact_points c
                        WHERE c.organization_id = p.organization_id AND c.person_id = p.id AND c.type = 'email' AND c.is_primary),
                       (SELECT c.value FROM people.contact_points c
                        WHERE c.organization_id = p.organization_id AND c.person_id = p.id AND c.type = 'phone' AND c.is_primary),
                       (SELECT string_agg(c.value, '; ' ORDER BY c.type, c.value) FROM people.contact_points c
                        WHERE c.organization_id = p.organization_id AND c.person_id = p.id AND NOT c.is_primary),
                       (SELECT string_agg(t.name, '; ' ORDER BY lower(t.name)) FROM people.person_tags pt
                        JOIN people.tags t ON t.organization_id = pt.organization_id AND t.id = pt.tag_id
                        WHERE pt.organization_id = p.organization_id AND pt.person_id = p.id),
                       p.merged_into_id, p.created_at
                FROM people.people p
                LEFT JOIN organizations.memberships m ON m.organization_id = p.organization_id AND m.id = p.membership_id
                WHERE p.organization_id = $1
                ORDER BY p.created_at, p.id
                """,
                organizationId))
            await using (var reader = await command.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    var id = reader.GetGuid(0);
                    var rowId = $"P{ids.Count + 1}";
                    ids[id] = rowId;
                    names[id] = reader.GetString(1);
                    var row = new List<object?>
                    {
                        rowId,
                        reader.GetString(1),
                        await TextAsync(reader, 2),
                        await TextAsync(reader, 3),
                        await reader.IsDBNullAsync(4, cancellationToken) ? null : await reader.GetFieldValueAsync<DateOnly>(4, cancellationToken),
                        reader.GetString(5),
                        await TextAsync(reader, 6),
                        await TextAsync(reader, 7),
                        reader.GetString(8),
                        reader.GetBoolean(9),
                        await TextAsync(reader, 10),
                        await TextAsync(reader, 11),
                        await TextAsync(reader, 12),
                        await TextAsync(reader, 13)
                    };
                    row.AddRange(ConsentColumns.Select(c => (object?)consents.GetValueOrDefault((id, c.Purpose, c.Channel))));
                    row.Add(null);
                    row.Add(Local(await reader.GetFieldValueAsync<DateTimeOffset>(15, cancellationToken)));
                    rows.Add([.. row]);
                    mergedInto.Add(await reader.IsDBNullAsync(14, cancellationToken) ? null : reader.GetGuid(14));
                }
            }

            // A merged record points at the survivor, which may come later in the file.
            for (var i = 0; i < rows.Count; i++)
            {
                rows[i][^2] = mergedInto[i] is { } survivor ? ids.GetValueOrDefault(survivor) : null;
                csv.Row(rows[i]);
            }

            return new Linked(csv, ids, names);
        }

        public async Task<CsvWriter> NotesAsync(Linked people)
        {
            var csv = new CsvWriter("person_row_id", "person_name", "created_at", "author_role", "body");
            await using var command = unitOfWork.Command(
                "SELECT person_id, created_at, author_role, body FROM people.person_notes WHERE organization_id = $1 ORDER BY created_at, id",
                organizationId);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                var person = reader.GetGuid(0);
                csv.Row(
                    people.Ids.GetValueOrDefault(person),
                    people.Names!.GetValueOrDefault(person),
                    Local(await reader.GetFieldValueAsync<DateTimeOffset>(1, cancellationToken)),
                    reader.GetString(2),
                    reader.GetString(3));
            }

            return csv;
        }

        public async Task<Linked> ProductsAsync()
        {
            var csv = new CsvWriter("row_id", "name", "kind", "entries", "valid_days", "weekly_cap", "class_category", "price_ils", "status", "created_at");
            var ids = new Dictionary<Guid, string>();
            await using var command = unitOfWork.Command(
                """
                SELECT id, name, kind, entries, valid_days, weekly_cap, class_category, price_agorot, status, created_at
                FROM scheduling.pass_products
                WHERE organization_id = $1
                ORDER BY created_at, id
                """,
                organizationId);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                var rowId = $"PR{ids.Count + 1}";
                ids[reader.GetGuid(0)] = rowId;
                csv.Row(
                    rowId,
                    reader.GetString(1),
                    reader.GetString(2),
                    await IntAsync(reader, 3),
                    reader.GetInt32(4),
                    await IntAsync(reader, 5),
                    await TextAsync(reader, 6),
                    Shekels(await IntAsync(reader, 7)),
                    reader.GetString(8),
                    Local(await reader.GetFieldValueAsync<DateTimeOffset>(9, cancellationToken)));
            }

            return new Linked(csv, ids);
        }

        public async Task<CsvWriter> PassesAsync(Linked people, Dictionary<Guid, string> products)
        {
            var csv = new CsvWriter(
                "row_id", "person_row_id", "person_name", "product_row_id", "product_name", "kind", "starts_on", "ends_on",
                "entries", "entries_used", "entries_left", "status", "source", "to_pay_at_studio", "freezes", "note", "created_at");
            await using var command = unitOfWork.Command(
                """
                SELECT ps.person_id, ps.product_id, pp.name, pp.kind, ps.starts_on, ps.ends_on, ps.entries, ps.entries_used,
                       ps.status, ps.source, ps.to_pay_at_studio,
                       (SELECT string_agg(to_char(f.starts_on, 'YYYY-MM-DD') || ' to ' || to_char(f.ends_on, 'YYYY-MM-DD'), '; ' ORDER BY f.starts_on, f.id)
                        FROM scheduling.pass_freezes f WHERE f.organization_id = ps.organization_id AND f.pass_id = ps.id),
                       ps.note, ps.created_at
                FROM scheduling.passes ps
                JOIN scheduling.pass_products pp ON pp.organization_id = ps.organization_id AND pp.id = ps.product_id
                WHERE ps.organization_id = $1
                ORDER BY ps.created_at, ps.id
                """,
                organizationId);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                var person = reader.GetGuid(0);
                var entries = await IntAsync(reader, 6);
                var used = reader.GetInt32(7);
                csv.Row(
                    $"PA{csv.Count + 1}",
                    people.Ids.GetValueOrDefault(person),
                    people.Names!.GetValueOrDefault(person),
                    products.GetValueOrDefault(reader.GetGuid(1)),
                    reader.GetString(2),
                    reader.GetString(3),
                    await reader.GetFieldValueAsync<DateOnly>(4, cancellationToken),
                    await reader.GetFieldValueAsync<DateOnly>(5, cancellationToken),
                    entries,
                    used,
                    entries - used,
                    reader.GetString(8),
                    reader.GetString(9),
                    reader.GetBoolean(10),
                    await TextAsync(reader, 11),
                    await TextAsync(reader, 12),
                    Local(await reader.GetFieldValueAsync<DateTimeOffset>(13, cancellationToken)));
            }

            return csv;
        }

        public async Task<Linked> ClassesAsync()
        {
            var csv = new CsvWriter("row_id", "name", "category", "default_minutes", "description", "status", "created_at");
            var ids = new Dictionary<Guid, string>();
            await using var command = unitOfWork.Command(
                "SELECT id, name, category, default_minutes, description, status, created_at FROM scheduling.class_types WHERE organization_id = $1 ORDER BY created_at, id",
                organizationId);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                var rowId = $"C{ids.Count + 1}";
                ids[reader.GetGuid(0)] = rowId;
                csv.Row(
                    rowId,
                    reader.GetString(1),
                    reader.GetString(2),
                    reader.GetInt32(3),
                    await TextAsync(reader, 4),
                    reader.GetString(5),
                    Local(await reader.GetFieldValueAsync<DateTimeOffset>(6, cancellationToken)));
            }

            return new Linked(csv, ids);
        }

        public async Task<Linked> SessionsAsync(Dictionary<Guid, string> classes)
        {
            var csv = new CsvWriter(
                "row_id", "class_row_id", "class_name", "local_date", "starts_at", "ends_at", "instructor", "room", "capacity",
                "booked_count", "status", "event_title", "event_description", "event_price_ils", "pass_required", "member_note");
            var ids = new Dictionary<Guid, string>();
            await using var command = unitOfWork.Command(
                """
                SELECT s.id, s.class_type_id, ct.name, s.local_date, s.starts_at, s.ends_at,
                       (SELECT i.display_name FROM people.people i
                        WHERE i.organization_id = s.organization_id AND i.membership_id = s.instructor_membership_id),
                       r.name, s.capacity, s.booked_count, s.status, s.event_title, s.event_description, s.event_price_agorot,
                       s.pass_required, s.member_note
                FROM scheduling.sessions s
                JOIN scheduling.class_types ct ON ct.organization_id = s.organization_id AND ct.id = s.class_type_id
                LEFT JOIN scheduling.rooms r ON r.organization_id = s.organization_id AND r.id = s.room_id
                WHERE s.organization_id = $1
                ORDER BY s.starts_at, s.id
                """,
                organizationId);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                var rowId = $"S{ids.Count + 1}";
                ids[reader.GetGuid(0)] = rowId;
                csv.Row(
                    rowId,
                    classes.GetValueOrDefault(reader.GetGuid(1)),
                    reader.GetString(2),
                    await reader.GetFieldValueAsync<DateOnly>(3, cancellationToken),
                    Local(await reader.GetFieldValueAsync<DateTimeOffset>(4, cancellationToken)),
                    Local(await reader.GetFieldValueAsync<DateTimeOffset>(5, cancellationToken)),
                    await TextAsync(reader, 6),
                    await TextAsync(reader, 7),
                    reader.GetInt32(8),
                    reader.GetInt32(9),
                    reader.GetString(10),
                    await TextAsync(reader, 11),
                    await TextAsync(reader, 12),
                    Shekels(await IntAsync(reader, 13)),
                    reader.GetBoolean(14),
                    await TextAsync(reader, 15));
            }

            return new Linked(csv, ids);
        }

        public async Task<CsvWriter> BookingsAsync(Linked people, Dictionary<Guid, string> sessions)
        {
            var csv = new CsvWriter(
                "row_id", "session_row_id", "person_row_id", "person_name", "class_name", "session_starts_at", "status", "attended",
                "waitlist_position", "late_cancel", "cancel_reason", "cancelled_at", "to_pay_at_studio", "booked_at");
            await using var command = unitOfWork.Command(
                """
                SELECT b.session_id, b.person_id, ct.name, s.starts_at, b.status, b.waitlist_position, b.late_cancel, b.cancel_reason,
                       b.cancelled_at, b.to_pay_at_studio, b.created_at
                FROM scheduling.bookings b
                JOIN scheduling.sessions s ON s.organization_id = b.organization_id AND s.id = b.session_id
                JOIN scheduling.class_types ct ON ct.organization_id = s.organization_id AND ct.id = s.class_type_id
                WHERE b.organization_id = $1
                ORDER BY s.starts_at, b.created_at, b.id
                """,
                organizationId);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                var person = reader.GetGuid(1);
                var status = reader.GetString(4);
                csv.Row(
                    $"B{csv.Count + 1}",
                    sessions.GetValueOrDefault(reader.GetGuid(0)),
                    people.Ids.GetValueOrDefault(person),
                    people.Names!.GetValueOrDefault(person),
                    reader.GetString(2),
                    Local(await reader.GetFieldValueAsync<DateTimeOffset>(3, cancellationToken)),
                    status,
                    status switch { "attended" => true, "no_show" => false, _ => null },
                    await IntAsync(reader, 5),
                    reader.GetBoolean(6),
                    await TextAsync(reader, 7),
                    await reader.IsDBNullAsync(8, cancellationToken) ? null : Local(await reader.GetFieldValueAsync<DateTimeOffset>(8, cancellationToken)),
                    reader.GetBoolean(9),
                    Local(await reader.GetFieldValueAsync<DateTimeOffset>(10, cancellationToken)));
            }

            return csv;
        }

        private DateTimeOffset Local(DateTimeOffset value) => TimeZoneInfo.ConvertTime(value, zone);

        private async Task<string?> TextAsync(NpgsqlDataReader reader, int ordinal) =>
            await reader.IsDBNullAsync(ordinal, cancellationToken) ? null : reader.GetString(ordinal);

        private async Task<int?> IntAsync(NpgsqlDataReader reader, int ordinal) =>
            await reader.IsDBNullAsync(ordinal, cancellationToken) ? null : reader.GetInt32(ordinal);

        /// <summary>Agorot as shekels with two decimals: 12000 is 120.00.</summary>
        private static decimal? Shekels(int? agorot) => agorot is { } a ? new decimal(a, 0, 0, false, 2) : null;
    }

    private static byte[] Zip(List<(string Name, CsvWriter Csv)> files, string readme)
    {
        using var buffer = new MemoryStream();
        using (var archive = new ZipArchive(buffer, ZipArchiveMode.Create, leaveOpen: true))
        {
            Add(archive, "README.txt", [0xEF, 0xBB, 0xBF, .. Encoding.UTF8.GetBytes(readme)]);
            foreach (var (name, csv) in files)
            {
                Add(archive, $"{name}.csv", csv.ToBytes());
            }
        }

        return buffer.ToArray();
    }

    private static void Add(ZipArchive archive, string name, byte[] bytes)
    {
        var entry = archive.CreateEntry(name, CompressionLevel.Optimal);
        using var stream = entry.Open();
        stream.Write(bytes);
    }

    /// <summary>The README in Hebrew (docs/41 section 2): the studio, the time, each file, and what is left out and why.</summary>
    private static string Readme(Studio studio, DateTimeOffset local, Dictionary<string, int> counts)
    {
        string Rows(string file) => counts[file].ToString(CultureInfo.InvariantCulture);
        string[] contactLabels = ["טלפון", "וואטסאפ", "מייל", "כתובת"];
        var contact = contactLabels.Zip(studio.Contact).Where(c => c.Second is not null).Select(c => $"{c.First}: {c.Second}").ToArray();
        var lines = new[]
        {
            "ייצוא נתוני הסטודיו מ-Tempo",
            string.Empty,
            $"הסטודיו: {studio.Name}",
            $"הכתובת ב-Tempo: {studio.Slug}",
            $"זמן הייצוא: {local.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture)}, לפי שעון הסטודיו ({studio.ZoneId})",
            contact.Length == 0 ? "פרטי הקשר של הסטודיו: לא נרשמו" : $"פרטי הקשר של הסטודיו: {string.Join(", ", contact)}",
            string.Empty,
            "הקבצים הם CSV בקידוד UTF-8, ונפתחים ב-Excel או ב-Google Sheets.",
            string.Empty,
            $"people.csv: האנשים בסטודיו ({Rows("people")} שורות). שם, תאריך לידה, פרטי קשר, סטטוס, תפקיד בסטודיו, תגיות, ומצב ההסכמה לדיוור ולתזכורות בכל ערוץ (granted ניתנה, withdrawn בוטלה, ריק אם לא נרשמה).",
            $"notes.csv: הערות הצוות על כל אדם ({Rows("notes")} שורות). הכותב מופיע לפי תפקידו בלבד (owner בעלים, admin מנהל, staff צוות), לא בשמו.",
            $"passes.csv: הכרטיסיות והמנויים של האנשים ({Rows("passes")} שורות). המוצר, התאריכים, כמה כניסות נוצלו וכמה נותרו, הסטטוס וההקפאות.",
            $"products.csv: סוגי הכרטיסיות והמנויים של הסטודיו ({Rows("products")} שורות), והמחיר בשקלים.",
            $"classes.csv: סוגי השיעורים ({Rows("classes")} שורות).",
            $"sessions.csv: השיעורים בלוח, אלה שעברו ואלה שעוד יבואו ({Rows("sessions")} שורות).",
            $"bookings.csv: ההרשמות לשיעורים והנוכחות ({Rows("bookings")} שורות). בעמודה attended: true הגיע, false לא הגיע, ריק אם עוד לא סומן.",
            string.Empty,
            "איך הקבצים מקושרים",
            "לכל שורה יש מזהה של הייצוא הזה בלבד, בעמודה row_id: P לאדם, PR למוצר, PA לכרטיסייה או מנוי, C לסוג שיעור, S לשיעור, B להרשמה. עמודה כמו person_row_id מפנה לשורה בקובץ אחר. המזהים נקבעים מחדש בכל ייצוא, ואינם המזהים הפנימיים של Tempo.",
            string.Empty,
            "הסימן ' בתחילת תא",
            "תא טקסט שמתחיל בסימן =, +, -, @, בטאב או במעבר שורה (CR) קיבל ' בתחילתו, כדי שגיליון אלקטרוני לא יפעיל אותו כנוסחה. כך גם מספרי טלפון בכתיב בין-לאומי, למשל '+972. מספרים ותאריכים נכתבו כמו שהם.",
            "אנשים שעזבו את הסטודיו (בארכיון, מוזגו לרשומה אחרת, או שהחברות שלהם הוסרה) כלולים גם הם, כי הרשומות שייכות לסטודיו.",
            "תאריכים בצורה YYYY-MM-DD. זמנים לפי שעון הסטודיו, עם ההפרש משעון UTC.",
            string.Empty,
            "מה לא נכלל, ולמה",
            "הצהרות בריאות: זה מידע רגיש. הן לא נמסרות בייצוא של כל הסטודיו עד שיתקבל על כך אישור משפטי.",
            "יומן הפעולות (audit): רישום פנימי של Tempo לצורכי אבטחה.",
            "פרטי התחברות, אסימונים ומזהים פנימיים של Tempo: אין להם משמעות מחוץ ל-Tempo.",
            "תמונות: אפשר לבקש אותן בנפרד."
        };
        return string.Join("\r\n", lines) + "\r\n";
    }
}
