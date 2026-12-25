using Npgsql;
using Tempo.Platform.BuildingBlocks.Errors;
using Tempo.Platform.BuildingBlocks.Persistence;
using Tempo.Platform.BuildingBlocks.Tenancy;
using Tempo.Platform.Modules.Audit;
using Tempo.Platform.Modules.Notifications.Application;

namespace Tempo.Platform.Modules.Scheduling.Application;

public sealed record ClosureMessage(string? Subject, string? Body);

public sealed record NewClosure(DateOnly? StartsOn, DateOnly? EndsOn, string? Title, bool ExtendPasses, ClosureMessage? Announcement);

/// <summary>What closing did, for staff who run the timetable.</summary>
public sealed record ClosureSummaryView(int Sessions, int Booked, int Waitlisted, int PassesExtended, bool ExtendPasses, bool CanUndo, DateTimeOffset CreatedAt);

/// <summary><paramref name="Summary"/> is null for a caller without `schedule.manage`.</summary>
public sealed record ClosureView(Guid Id, DateOnly StartsOn, DateOnly EndsOn, string Title, ClosureSummaryView? Summary);

public sealed record ClosureSessionView(Guid SessionId, DateTimeOffset StartsAt, DateOnly LocalDate, string ClassTypeName, string? InstructorName, int Booked, int Waitlisted);

public sealed record ClosureTotalsView(int Sessions, int Booked, int Waitlisted, int People, int WithoutLogin, int Passes);

public sealed record ClosurePreviewView(IReadOnlyList<ClosureSessionView> Sessions, ClosureTotalsView Totals, DateOnly ScheduledThrough, int Recipients, int MaxRecipients);

public sealed record ClosureUndoneView(int SessionsReopened, int PassesShortened, int PassesKept);

/// <summary>Closing the studio for a day or a range (docs/44): classes, places, passes and one message, in one transaction.</summary>
public interface IClosureService
{
    Task<IReadOnlyList<ClosureView>> ListAsync(TenantContext tenant, DateOnly? from, DateOnly? until, CancellationToken cancellationToken);

    Task<ClosurePreviewView> PreviewAsync(TenantContext tenant, DateOnly? startsOn, DateOnly? endsOn, CancellationToken cancellationToken);

    Task<ClosureView> CreateAsync(TenantContext tenant, NewClosure closure, CancellationToken cancellationToken);

    Task<ClosureUndoneView> UndoAsync(TenantContext tenant, Guid closureId, ClosureMessage? announcement, CancellationToken cancellationToken);
}

public sealed class ClosureService(IDataSourceProvider dataSources, TimeProvider clock) : IClosureService
{
    public const int MaxDays = 60;
    public const int MaxDaysAhead = 365;
    public const int MaxRangeDays = 400;
    private const int TitleMax = 80;

    /// <summary>The notice of someone who lost a place: the bookings group, so switching off studio news does not hide it (HC-5).</summary>
    public const string ClosedKind = "studio.closed";

    // $1 organization, $2 and $3 the closed days, $4 now. HC-2: every class in the range that has not started.
    private const string ClosingSessions =
        """
        FROM scheduling.sessions s
        WHERE s.organization_id = $1 AND s.local_date BETWEEN $2 AND $3 AND s.starts_at > $4 AND s.status = 'scheduled'
        """;

    // $1 organization, $2 and $3 the closed days. Section 4: closed days on which the pass was valid, less the frozen ones.
    private const string ClosedPassDays =
        """
        SELECT ps.id, ps.ends_on,
               (SELECT count(*)::int
                FROM generate_series(0, least(ps.ends_on, $3) - greatest(ps.starts_on, $2)) AS i
                WHERE NOT EXISTS (SELECT 1 FROM scheduling.pass_freezes f
                                  WHERE f.organization_id = ps.organization_id AND f.pass_id = ps.id
                                    AND greatest(ps.starts_on, $2) + i BETWEEN f.starts_on AND f.ends_on)) AS days
        FROM scheduling.passes ps
        WHERE ps.organization_id = $1 AND ps.status = 'active' AND ps.starts_on <= $3 AND ps.ends_on >= $2
        """;

    /// <summary>
    /// Taken by everything that creates weekly classes, before it locks a template: a closure waits for them and they
    /// wait for a closure, so no class slips into closed days while the studio is closing (HC-3).
    /// </summary>
    internal static async Task HoldClosuresAsync(UnitOfWork unitOfWork, Guid organizationId, CancellationToken cancellationToken)
    {
        await using var command = unitOfWork.Command("SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 0))", LockName(organizationId));
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    public async Task<IReadOnlyList<ClosureView>> ListAsync(TenantContext tenant, DateOnly? from, DateOnly? until, CancellationToken cancellationToken)
    {
        if (from is not { } first || until is not { } last || last < first || last.DayNumber - first.DayNumber > MaxRangeDays)
        {
            throw new DomainRuleViolationException(ViolationKind.Validation, "range.invalid", $"Ask for `from` and `to`, at most {MaxRangeDays} days apart.");
        }

        await using var unitOfWork = await BeginAsync(tenant, cancellationToken);
        return await ClosuresAsync(unitOfWork, tenant, "AND status = 'active' AND starts_on <= $3 AND ends_on >= $2 ORDER BY starts_on", cancellationToken, first, last);
    }

    public async Task<ClosurePreviewView> PreviewAsync(TenantContext tenant, DateOnly? startsOn, DateOnly? endsOn, CancellationToken cancellationToken)
    {
        await using var unitOfWork = await BeginAsync(tenant, cancellationToken);
        var today = await TodayAsync(unitOfWork, tenant, cancellationToken);
        var (first, last) = Dates(startsOn, endsOn, today);
        await RefuseOverlapAsync(unitOfWork, tenant, first, last, cancellationToken);
        var now = clock.GetUtcNow();

        var sessions = new List<ClosureSessionView>();
        await using (var command = unitOfWork.Command(
            $"""
            SELECT s.id, s.starts_at, s.local_date,
                   (SELECT coalesce(s.event_title, ct.name) FROM scheduling.class_types ct WHERE ct.organization_id = s.organization_id AND ct.id = s.class_type_id),
                   (SELECT p.display_name FROM people.people p WHERE p.organization_id = s.organization_id AND p.membership_id = s.instructor_membership_id),
                   (SELECT count(*)::int FROM scheduling.bookings b WHERE b.organization_id = s.organization_id AND b.session_id = s.id AND b.status = 'booked'),
                   (SELECT count(*)::int FROM scheduling.bookings b WHERE b.organization_id = s.organization_id AND b.session_id = s.id AND b.status = 'waitlisted')
            {ClosingSessions}
            ORDER BY s.starts_at, s.id
            """,
            tenant.OrganizationId, first, last, now))
        await using (var reader = await command.ExecuteReaderAsync(cancellationToken))
        {
            while (await reader.ReadAsync(cancellationToken))
            {
                sessions.Add(new ClosureSessionView(
                    reader.GetGuid(0),
                    await reader.GetFieldValueAsync<DateTimeOffset>(1, cancellationToken),
                    await reader.GetFieldValueAsync<DateOnly>(2, cancellationToken),
                    reader.GetString(3),
                    await reader.IsDBNullAsync(4, cancellationToken) ? null : reader.GetString(4),
                    reader.GetInt32(5),
                    reader.GetInt32(6)));
            }
        }

        var recipients = await AnnouncementService.CountRecipientsAsync(unitOfWork, tenant.OrganizationId, cancellationToken);
        await using var totals = unitOfWork.Command(
            $"""
            WITH holders AS (
                SELECT DISTINCT b.person_id FROM scheduling.bookings b
                WHERE b.organization_id = $1 AND b.status IN ('booked', 'waitlisted') AND b.session_id IN (SELECT s.id {ClosingSessions})
            )
            SELECT (SELECT count(*)::int FROM holders),
                   (SELECT count(*)::int FROM holders h WHERE NOT EXISTS (
                       SELECT 1 FROM people.people pe
                       JOIN organizations.memberships m ON m.organization_id = pe.organization_id AND m.id = pe.membership_id AND m.status = 'active'
                       WHERE pe.organization_id = $1 AND pe.id = h.person_id AND pe.status = 'active')),
                   (SELECT count(*)::int FROM ({ClosedPassDays}) d WHERE d.days > 0)
            """,
            tenant.OrganizationId, first, last, now);
        await using var totalsReader = await totals.ExecuteReaderAsync(cancellationToken);
        await totalsReader.ReadAsync(cancellationToken);
        return new ClosurePreviewView(
            sessions,
            new ClosureTotalsView(sessions.Count, sessions.Sum(s => s.Booked), sessions.Sum(s => s.Waitlisted), totalsReader.GetInt32(0), totalsReader.GetInt32(1), totalsReader.GetInt32(2)),
            today.AddDays(TimetableService.HorizonDays),
            recipients,
            AnnouncementService.MaxRecipients);
    }

    public Task<ClosureView> CreateAsync(TenantContext tenant, NewClosure closure, CancellationToken cancellationToken) =>
        AgainAfterDeadlockAsync(() => CloseAsync(tenant, closure, cancellationToken));

    /// <summary>
    /// Closing locks the classes and then their bookings; a member who cancels locks the booking first. When the two
    /// meet, PostgreSQL ends one of them. Everything here is one transaction, so ours can simply run again.
    /// </summary>
    private static async Task<T> AgainAfterDeadlockAsync<T>(Func<Task<T>> run)
    {
        var attempt = 1;
        while (true)
        {
            try
            {
                return await run();
            }
            catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.DeadlockDetected && attempt < 3)
            {
                attempt++;
            }
        }
    }

    private async Task<ClosureView> CloseAsync(TenantContext tenant, NewClosure closure, CancellationToken cancellationToken)
    {
        var title = closure.Title?.Trim() ?? string.Empty;
        await using var unitOfWork = await BeginAsync(tenant, cancellationToken);
        await CloseOffAsync(unitOfWork, tenant.OrganizationId, cancellationToken);
        var (first, last) = Dates(closure.StartsOn, closure.EndsOn, await TodayAsync(unitOfWork, tenant, cancellationToken));
        if (title.Length is 0 or > TitleMax || title.Any(char.IsControl))
        {
            throw Invalid("title", $"Write one line of 1 to {TitleMax} characters.");
        }

        var message = closure.Announcement is { } input ? AnnouncementService.Text(input.Subject, input.Body) : null;
        await RefuseOverlapAsync(unitOfWork, tenant, first, last, cancellationToken);

        var now = clock.GetUtcNow();
        var sessions = await LockSessionsAsync(unitOfWork, tenant, first, last, now, cancellationToken);
        var (holders, booked, waitlisted) = await CancelPlacesAsync(unitOfWork, tenant, sessions, cancellationToken);
        if (message is null && booked + waitlisted > 0)
        {
            throw new DomainRuleViolationException(ViolationKind.Validation, "closure.announcement_required", "Closing cancels people's places, so tell them why.", "announcement");
        }

        var id = Guid.CreateVersion7();
        await using (var insert = unitOfWork.Command(
            """
            INSERT INTO scheduling.closures (organization_id, id, starts_on, ends_on, title, extend_passes, status, sessions, booked, waitlisted, created_by, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8, $9, $10, $11)
            """,
            tenant.OrganizationId, id, first, last, title, closure.ExtendPasses, sessions.Length, booked, waitlisted, tenant.MembershipId, now))
        {
            await insert.ExecuteNonQueryAsync(cancellationToken);
        }

        await using (var cancel = unitOfWork.Command(
            """
            UPDATE scheduling.sessions SET status = 'cancelled', booked_count = 0, closure_id = $3, updated_at = now(), version = version + 1
            WHERE organization_id = $1 AND id = ANY($2)
            """,
            tenant.OrganizationId, sessions, id))
        {
            await cancel.ExecuteNonQueryAsync(cancellationToken);
        }

        var extended = closure.ExtendPasses ? await ExtendPassesAsync(unitOfWork, tenant, id, first, last, cancellationToken) : 0;
        var recipients = message is null
            ? 0
            : (await AnnouncementService.WriteAsync(unitOfWork, tenant, message, now, person => holders.Contains(person) ? ClosedKind : AnnouncementService.Kind, cancellationToken)).Recipients;
        await AuditAsync(unitOfWork, tenant, "studio.closed", id, new { startsOn = first, endsOn = last, sessions = sessions.Length, booked, waitlisted, passesExtended = extended, recipients }, cancellationToken);
        var created = (await ClosuresAsync(unitOfWork, tenant, "AND id = $2", cancellationToken, id)).Single();
        await unitOfWork.CommitAsync(cancellationToken);
        return created;
    }

    public Task<ClosureUndoneView> UndoAsync(TenantContext tenant, Guid closureId, ClosureMessage? announcement, CancellationToken cancellationToken) =>
        AgainAfterDeadlockAsync(() => TakeBackAsync(tenant, closureId, announcement, cancellationToken));

    private async Task<ClosureUndoneView> TakeBackAsync(TenantContext tenant, Guid closureId, ClosureMessage? announcement, CancellationToken cancellationToken)
    {
        var message = announcement is { } input ? AnnouncementService.Text(input.Subject, input.Body) : null;
        await using var unitOfWork = await BeginAsync(tenant, cancellationToken);
        await CloseOffAsync(unitOfWork, tenant.OrganizationId, cancellationToken);
        await using (var find = unitOfWork.Command("SELECT status, starts_on FROM scheduling.closures WHERE organization_id = $1 AND id = $2 FOR UPDATE", tenant.OrganizationId, closureId))
        await using (var reader = await find.ExecuteReaderAsync(cancellationToken))
        {
            if (!await reader.ReadAsync(cancellationToken))
            {
                throw new DomainRuleViolationException(ViolationKind.NotFound, "closure.not_found", "Closure not found.");
            }

            if (reader.GetString(0) == "undone")
            {
                throw Conflict("closure.undone", "This closure was already taken back.");
            }

            var startsOn = await reader.GetFieldValueAsync<DateOnly>(1, cancellationToken);
            await reader.DisposeAsync();
            if (await TodayAsync(unitOfWork, tenant, cancellationToken) >= startsOn)
            {
                throw Conflict("closure.started", "The first closed day has come; add single classes instead.");
            }
        }

        var now = clock.GetUtcNow();
        int reopened;
        // A weekly class comes back only where its rule still puts it: not after its end, nor on a weekday it left.
        await using (var open = unitOfWork.Command(
            """
            UPDATE scheduling.sessions s SET status = 'scheduled', closure_id = NULL, updated_at = now(), version = s.version + 1
            WHERE s.organization_id = $1 AND s.closure_id = $2 AND s.starts_at > $3
              AND (s.template_id IS NULL OR EXISTS (
                  SELECT 1 FROM scheduling.templates t
                  WHERE t.organization_id = s.organization_id AND t.id = s.template_id
                    AND (t.valid_until IS NULL OR s.local_date <= t.valid_until) AND t.weekday = extract(dow FROM s.local_date)))
            """,
            tenant.OrganizationId, closureId, now))
        {
            reopened = await open.ExecuteNonQueryAsync(cancellationToken);
        }

        var (shortened, kept) = await TakeBackDaysAsync(unitOfWork, tenant, closureId, cancellationToken);
        await using (var undo = unitOfWork.Command(
            "UPDATE scheduling.closures SET status = 'undone', undone_by = $3, undone_at = $4 WHERE organization_id = $1 AND id = $2",
            tenant.OrganizationId, closureId, tenant.MembershipId, now))
        {
            await undo.ExecuteNonQueryAsync(cancellationToken);
        }

        var recipients = message is null ? 0 : (await AnnouncementService.WriteAsync(unitOfWork, tenant, message, now, _ => AnnouncementService.Kind, cancellationToken)).Recipients;
        await AuditAsync(unitOfWork, tenant, "studio.closure_undone", closureId, new { sessionsReopened = reopened, passesShortened = shortened, passesKept = kept, recipients }, cancellationToken);
        await unitOfWork.CommitAsync(cancellationToken);
        return new ClosureUndoneView(reopened, shortened, kept);
    }

    private static async Task<Guid[]> LockSessionsAsync(UnitOfWork unitOfWork, TenantContext tenant, DateOnly first, DateOnly last, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var sessions = new List<Guid>();
        await using var command = unitOfWork.Command($"SELECT s.id {ClosingSessions} ORDER BY s.id FOR UPDATE OF s", tenant.OrganizationId, first, last, now);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            sessions.Add(reader.GetGuid(0));
        }

        return [.. sessions];
    }

    /// <summary>HC-4: as for one cancelled class (docs/29 C-8), in two statements however many places there are.</summary>
    private static async Task<(HashSet<Guid> Holders, int Booked, int Waitlisted)> CancelPlacesAsync(UnitOfWork unitOfWork, TenantContext tenant, Guid[] sessions, CancellationToken cancellationToken)
    {
        var holders = new HashSet<Guid>();
        var bookings = new List<Guid>();
        var booked = 0;
        await using (var cancel = unitOfWork.Command(
            """
            WITH live AS (
                SELECT id, person_id, status FROM scheduling.bookings
                WHERE organization_id = $1 AND session_id = ANY($2) AND status IN ('booked', 'waitlisted')
                ORDER BY id FOR UPDATE
            ), cancelled AS (
                UPDATE scheduling.bookings b SET status = 'cancelled', cancel_reason = 'session_cancelled', updated_at = now(), version = b.version + 1
                FROM live WHERE b.organization_id = $1 AND b.id = live.id
            )
            SELECT id, person_id, status FROM live
            """,
            tenant.OrganizationId, sessions))
        await using (var reader = await cancel.ExecuteReaderAsync(cancellationToken))
        {
            while (await reader.ReadAsync(cancellationToken))
            {
                bookings.Add(reader.GetGuid(0));
                holders.Add(reader.GetGuid(1));
                booked += reader.GetString(2) == "booked" ? 1 : 0;
            }
        }

        await using var entries = unitOfWork.Command(
            """
            WITH used AS (
                UPDATE scheduling.pass_uses SET status = 'returned', updated_at = now(), version = version + 1
                WHERE organization_id = $1 AND booking_id = ANY($2) AND status = 'held'
                RETURNING pass_id
            ), back AS (
                SELECT pass_id, count(*)::int AS entries FROM used GROUP BY pass_id
            )
            UPDATE scheduling.passes ps SET entries_used = ps.entries_used - back.entries, updated_at = now(), version = ps.version + 1
            FROM back WHERE ps.organization_id = $1 AND ps.id = back.pass_id AND ps.entries IS NOT NULL
            """,
            tenant.OrganizationId, bookings.ToArray());
        await entries.ExecuteNonQueryAsync(cancellationToken);
        return (holders, booked, bookings.Count - booked);
    }

    private static async Task<int> ExtendPassesAsync(UnitOfWork unitOfWork, TenantContext tenant, Guid closureId, DateOnly first, DateOnly last, CancellationToken cancellationToken)
    {
        // The rows first, so a freeze made at this moment is either counted or waits.
        await using (var hold = unitOfWork.Command(
            "SELECT 1 FROM scheduling.passes ps WHERE ps.organization_id = $1 AND ps.status = 'active' AND ps.starts_on <= $3 AND ps.ends_on >= $2 ORDER BY ps.id FOR UPDATE",
            tenant.OrganizationId, first, last))
        {
            await hold.ExecuteNonQueryAsync(cancellationToken);
        }

        // A pass that ends inside the closure counts its days from the last closed day, or they would be closed days.
        int extended;
        await using (var extend = unitOfWork.Command(
            $"""
            WITH moved AS (
                INSERT INTO scheduling.closure_pass_extensions (organization_id, closure_id, pass_id, days)
                SELECT $1, $4, d.id, greatest(d.ends_on, $3) - d.ends_on + d.days FROM ({ClosedPassDays}) d WHERE d.days > 0
                RETURNING pass_id, days
            )
            UPDATE scheduling.passes ps SET ends_on = ps.ends_on + moved.days, updated_at = now(), version = ps.version + 1
            FROM moved WHERE ps.organization_id = $1 AND ps.id = moved.pass_id
            """,
            tenant.OrganizationId, first, last, closureId))
        {
            extended = await extend.ExecuteNonQueryAsync(cancellationToken);
        }

        await using var count = unitOfWork.Command("UPDATE scheduling.closures SET passes_extended = $3 WHERE organization_id = $1 AND id = $2", tenant.OrganizationId, closureId, extended);
        await count.ExecuteNonQueryAsync(cancellationToken);
        return extended;
    }

    /// <summary>Section 5: the days go back, unless the pass holds a place in them or its owner waits for one there.</summary>
    private static async Task<(int Shortened, int Kept)> TakeBackDaysAsync(UnitOfWork unitOfWork, TenantContext tenant, Guid closureId, CancellationToken cancellationToken)
    {
        int extended;
        await using (var hold = unitOfWork.Command(
            """
            WITH held AS (
                SELECT ps.id FROM scheduling.passes ps
                JOIN scheduling.closure_pass_extensions e ON e.organization_id = ps.organization_id AND e.pass_id = ps.id
                WHERE ps.organization_id = $1 AND e.closure_id = $2 AND ps.status = 'active'
                ORDER BY ps.id FOR UPDATE OF ps
            )
            SELECT count(*)::int FROM held
            """,
            tenant.OrganizationId, closureId))
        {
            extended = (int)(await hold.ExecuteScalarAsync(cancellationToken))!;
        }

        // Freezes add and take whole days too, so the end cannot pass the start today; greatest() keeps it a rule.
        await using var shorten = unitOfWork.Command(
            """
            UPDATE scheduling.passes ps SET ends_on = greatest(ps.starts_on, ps.ends_on - e.days), updated_at = now(), version = ps.version + 1
            FROM scheduling.closure_pass_extensions e
            WHERE ps.organization_id = $1 AND e.organization_id = $1 AND e.closure_id = $2 AND e.pass_id = ps.id AND ps.status = 'active'
              AND NOT EXISTS (
                  SELECT 1 FROM scheduling.bookings b
                  JOIN scheduling.sessions s ON s.organization_id = b.organization_id AND s.id = b.session_id
                  LEFT JOIN scheduling.pass_uses u ON u.organization_id = b.organization_id AND u.booking_id = b.id AND u.status = 'held'
                  WHERE b.organization_id = $1 AND s.local_date > ps.ends_on - e.days AND s.local_date <= ps.ends_on
                    AND ((b.status = 'booked' AND u.pass_id = ps.id) OR (b.status = 'waitlisted' AND b.person_id = ps.person_id)))
            """,
            tenant.OrganizationId, closureId);
        var shortened = await shorten.ExecuteNonQueryAsync(cancellationToken);
        return (shortened, extended - shortened);
    }

    private async Task<IReadOnlyList<ClosureView>> ClosuresAsync(UnitOfWork unitOfWork, TenantContext tenant, string where, CancellationToken cancellationToken, params object?[] more)
    {
        var today = await TodayAsync(unitOfWork, tenant, cancellationToken);
        var summary = tenant.Has(Permissions.ScheduleManage);
        var closures = new List<ClosureView>();
        await using var command = unitOfWork.Command(
            $"SELECT id, starts_on, ends_on, title, sessions, booked, waitlisted, passes_extended, extend_passes, created_at FROM scheduling.closures WHERE organization_id = $1 {where}",
            [tenant.OrganizationId, .. more]);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            var startsOn = await reader.GetFieldValueAsync<DateOnly>(1, cancellationToken);
            closures.Add(new ClosureView(
                reader.GetGuid(0),
                startsOn,
                await reader.GetFieldValueAsync<DateOnly>(2, cancellationToken),
                reader.GetString(3),
                summary
                    ? new ClosureSummaryView(reader.GetInt32(4), reader.GetInt32(5), reader.GetInt32(6), reader.GetInt32(7), reader.GetBoolean(8), today < startsOn, await reader.GetFieldValueAsync<DateTimeOffset>(9, cancellationToken))
                    : null));
        }

        return closures;
    }

    private static async Task RefuseOverlapAsync(UnitOfWork unitOfWork, TenantContext tenant, DateOnly first, DateOnly last, CancellationToken cancellationToken)
    {
        await using var command = unitOfWork.Command(
            "SELECT 1 FROM scheduling.closures WHERE organization_id = $1 AND status = 'active' AND starts_on <= $3 AND ends_on >= $2 LIMIT 1",
            tenant.OrganizationId, first, last);
        if (await command.ExecuteScalarAsync(cancellationToken) is not null)
        {
            throw Conflict("closure.overlap", "The studio is already closed on some of these days.");
        }
    }

    /// <summary>HC-1.</summary>
    private static (DateOnly First, DateOnly Last) Dates(DateOnly? startsOn, DateOnly? endsOn, DateOnly today)
    {
        if (startsOn is not { } first || first < today || first > today.AddDays(MaxDaysAhead))
        {
            throw Invalid("startsOn", $"Start today or later, at most {MaxDaysAhead} days ahead.");
        }

        if (endsOn is not { } last || last < first || last.DayNumber - first.DayNumber >= MaxDays)
        {
            throw Invalid("endsOn", $"A closure runs 1 to {MaxDays} days.");
        }

        return (first, last);
    }

    private static async Task CloseOffAsync(UnitOfWork unitOfWork, Guid organizationId, CancellationToken cancellationToken)
    {
        await using var command = unitOfWork.Command("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", LockName(organizationId));
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private static string LockName(Guid organizationId) => $"scheduling.closures:{organizationId}";

    private async Task<DateOnly> TodayAsync(UnitOfWork unitOfWork, TenantContext tenant, CancellationToken cancellationToken) =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(clock.GetUtcNow(), await TimetableService.StudioZoneAsync(unitOfWork, tenant.OrganizationId, cancellationToken)).DateTime);

    private static DomainRuleViolationException Invalid(string field, string message) => new(ViolationKind.Validation, $"{field}.invalid", message, field);

    private static DomainRuleViolationException Conflict(string code, string message) => new(ViolationKind.Conflict, code, message);

    private static Task AuditAsync(UnitOfWork unitOfWork, TenantContext tenant, string action, Guid closureId, object data, CancellationToken cancellationToken) =>
        AuditWriter.WriteAsync(unitOfWork, new AuditEvent(tenant.OrganizationId, "user", tenant.UserAccountId, action, "closure", closureId, tenant.CorrelationId, data), cancellationToken);

    private Task<UnitOfWork> BeginAsync(TenantContext tenant, CancellationToken cancellationToken) =>
        UnitOfWork.BeginAsync(dataSources, DatabaseRole.Application, tenant.UserAccountId, tenant.OrganizationId, cancellationToken);
}
