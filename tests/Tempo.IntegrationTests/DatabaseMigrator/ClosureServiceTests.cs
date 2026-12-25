using FluentAssertions;
using Npgsql;
using Tempo.Platform.BuildingBlocks.Errors;
using Tempo.Platform.BuildingBlocks.Persistence;
using Tempo.Platform.BuildingBlocks.Tenancy;
using Tempo.Platform.Modules.Identity.Infrastructure;
using Tempo.Platform.Modules.Organizations.Application;
using Tempo.Platform.Modules.Organizations.Infrastructure;
using Tempo.Platform.Modules.People.Application;
using Tempo.Platform.Modules.Scheduling.Application;
using Xunit;

namespace Tempo.IntegrationTests.DatabaseMigrator;

/// <summary>Closing the studio (docs/44, rules HC-1 to HC-9) on PostgreSQL 18.</summary>
public sealed class ClosureServiceTests(PostgresFixture postgres) : IClassFixture<PostgresFixture>
{
    private static readonly TimeZoneInfo Israel = TimeZoneInfo.FindSystemTimeZoneById("Asia/Jerusalem");
    private static readonly ClosureMessage Message = new("סגורים בחג", "נתראה **אחרי** החג");

    [Fact]
    public async Task Closing_CancelsTheClassesAndPlaces_ReturnsEntries_AndTellsEachMemberOnce()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var s = await StudioAsync(db);
        var (noga, nogaPass) = await MemberAsync(db, s, "noga");
        var (rina, _) = await MemberAsync(db, s, "rina");
        var guest = await PersonAsync(s, "guest");
        await GrantAsync(s, guest);
        var first = await SessionAsync(db, s, 10, capacity: 1);
        var second = await SessionAsync(db, s, 12);
        var outside = await SessionAsync(db, s, 13);
        var before = await SessionAsync(db, s, 11);
        await s.Bookings.CancelSessionAsync(s.Owner, before, CancellationToken.None);
        await s.Bookings.BookAsync(s.Owner, first, noga, CancellationToken.None);
        (await s.Bookings.BookAsync(s.Owner, first, guest, CancellationToken.None)).Status.Should().Be("waitlisted");
        await s.Bookings.BookAsync(s.Owner, second, noga, CancellationToken.None);
        await s.Bookings.BookAsync(s.Owner, outside, noga, CancellationToken.None);

        var preview = await s.Closures.PreviewAsync(s.Owner, Day(10), Day(12), CancellationToken.None);
        preview.Totals.Should().Be(new ClosureTotalsView(2, 2, 1, 2, 1, 3), "two classes, two places, one waiting, two people of whom one has no login, three passes");
        preview.Sessions.Select(x => x.SessionId).Should().Equal(first, second);
        preview.Sessions[0].Should().BeEquivalentTo(new { Booked = 1, Waitlisted = 1, ClassTypeName = "פילאטיס" });
        preview.Recipients.Should().Be(3, "the owner and two members");
        (await db.AsMasterAsync("SELECT count(*) FROM scheduling.closures")).Should().Be(0L, "a preview writes nothing");

        var closed = await s.Closures.CreateAsync(s.Owner, new NewClosure(Day(10), Day(12), " חג ", false, Message), CancellationToken.None);

        closed.Should().BeEquivalentTo(new { StartsOn = Day(10), EndsOn = Day(12), Title = "חג" });
        closed.Summary.Should().BeEquivalentTo(new { Sessions = 2, Booked = 2, Waitlisted = 1, PassesExtended = 0, ExtendPasses = false, CanUndo = true });
        (await db.AsMasterAsync("SELECT count(*) FROM scheduling.sessions WHERE closure_id = $1 AND status = 'cancelled' AND booked_count = 0 AND id = ANY($2)", closed.Id, new[] { first, second })).Should().Be(2L);
        (await db.AsMasterAsync("SELECT closure_id FROM scheduling.sessions WHERE id = $1", before)).Should().Be(DBNull.Value, "a class cancelled earlier stays as it was");
        (await db.AsMasterAsync("SELECT status FROM scheduling.sessions WHERE id = $1", outside)).Should().Be("scheduled");
        (await db.AsMasterAsync("SELECT count(*) FROM scheduling.bookings WHERE status = 'cancelled' AND cancel_reason = 'session_cancelled'")).Should().Be(3L);
        (await db.AsMasterAsync("SELECT entries_used FROM scheduling.passes WHERE id = $1", nogaPass)).Should().Be(1, "both entries came back; the class outside keeps its one");
        (await db.AsMasterAsync("SELECT count(*) FROM scheduling.pass_uses WHERE pass_id = $1 AND status = 'held'", nogaPass)).Should().Be(1L);

        (await KindsAsync(db, noga)).Should().Equal(["studio.closed"], "one message for two places");
        (await KindsAsync(db, rina)).Should().Equal("studio.announcement");
        (await KindsAsync(db, guest)).Should().NotContain(k => k.StartsWith("studio.", StringComparison.Ordinal), "no login, no message");
        (await db.AsMasterAsync("SELECT count(*) FROM notifications.announcements WHERE recipients = 3")).Should().Be(1L);
        (await db.AsMasterAsync("SELECT count(*) FROM audit.audit_events WHERE action = 'studio.closed' AND target_id = $1 AND (data ->> 'booked')::int = 2", closed.Id)).Should().Be(1L);
        (await db.AsMasterAsync("SELECT count(*) FROM audit.audit_events WHERE data::text LIKE '%חג%'")).Should().Be(0L, "the audit keeps no words");
    }

    [Fact]
    public async Task AClassThatStartedToday_GoesOn()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var s = await StudioAsync(db);
        var running = await SessionAsync(db, s, 0);
        await db.AsMasterAsync("UPDATE scheduling.sessions SET starts_at = now() - interval '5 minutes', ends_at = now() + interval '45 minutes' WHERE id = $1", running);

        var closed = await s.Closures.CreateAsync(s.Owner, new NewClosure(Day(0), Day(0), "יום חופש", false, null), CancellationToken.None);

        closed.Summary!.Sessions.Should().Be(0);
        closed.Summary.CanUndo.Should().BeFalse("its first day is today");
        (await db.AsMasterAsync("SELECT status FROM scheduling.sessions WHERE id = $1", running)).Should().Be("scheduled");
    }

    [Fact]
    public async Task WeeklyClasses_CreatedLater_AreCreatedCancelled_AndAOneOffMayStillBeAdded()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var s = await StudioAsync(db);
        var weekly = await WeeklyAsync(s, Day(60).DayOfWeek);
        // Day 60 is past the eight weeks that exist today; day 11 is inside them.
        var far = await s.Closures.CreateAsync(s.Owner, new NewClosure(Day(58), Day(62), "חופשה", false, null), CancellationToken.None);
        var near = await s.Closures.CreateAsync(s.Owner, new NewClosure(Day(9), Day(12), "חג", false, null), CancellationToken.None);

        await new SchedulingDailyJob(db, new FixedClock(DateTimeOffset.UtcNow.AddDays(14))).RunAsync(CancellationToken.None);
        (await db.AsMasterAsync("SELECT status || ' ' || (closure_id = $3) FROM scheduling.sessions WHERE template_id = $1 AND local_date = $2", weekly, Day(60), far.Id)).Should().Be("cancelled true", "the daily job respects it");
        (await db.AsMasterAsync("SELECT status FROM scheduling.sessions WHERE template_id = $1 AND local_date = $2", weekly, Day(67))).Should().Be("scheduled");

        var added = await WeeklyAsync(s, Day(11).DayOfWeek);
        (await db.AsMasterAsync("SELECT closure_id FROM scheduling.sessions WHERE template_id = $1 AND local_date = $2 AND status = 'cancelled'", added, Day(11))).Should().Be(near.Id, "a new weekly class respects it");
        await s.Timetable.UpdateTemplateAsync(s.Owner, added, new TemplateChanges((int)Day(10).DayOfWeek, null, null, default, default, null, default), null, CancellationToken.None);
        (await db.AsMasterAsync("SELECT closure_id FROM scheduling.sessions WHERE template_id = $1 AND local_date = $2 AND status = 'cancelled'", added, Day(10))).Should().Be(near.Id, "a changed one too");
        (await db.AsMasterAsync("SELECT count(*) FROM scheduling.sessions WHERE status = 'scheduled' AND local_date BETWEEN $1 AND $2", Day(9), Day(12))).Should().Be(0L);

        var workshop = await s.Timetable.CreateSessionAsync(s.Owner, new NewSession(s.ClassType, Day(11), new TimeOnly(10, 0), null, null, null, 8), CancellationToken.None);
        workshop.Status.Should().Be("scheduled", "a holiday workshop is allowed (HC-8)");
    }

    [Fact]
    public async Task AClosure_StaysInItsOwnStudio()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var a = await StudioAsync(db);
        var b = await StudioAsync(db, "other");
        // Day 60 is past the eight weeks that exist today, so the daily job creates it, as the platform role.
        var weeklyA = await WeeklyAsync(a, Day(60).DayOfWeek);
        var weeklyB = await WeeklyAsync(b, Day(60).DayOfWeek);
        var openInB = await SessionAsync(db, b, 59);
        var closed = await a.Closures.CreateAsync(a.Owner, new NewClosure(Day(58), Day(62), "חופשה", true, null), CancellationToken.None);

        (await db.AsMasterAsync("SELECT status FROM scheduling.sessions WHERE id = $1", openInB)).Should().Be("scheduled");
        (await b.Closures.ListAsync(b.Owner, Day(0), Day(90), CancellationToken.None)).Should().BeEmpty();
        (await CodeAsync(() => b.Closures.UndoAsync(b.Owner, closed.Id, null, CancellationToken.None))).Should().Be("closure.not_found");
        (await db.AsMasterAsync("SELECT status FROM scheduling.closures WHERE id = $1", closed.Id)).Should().Be("active");

        await new SchedulingDailyJob(db, new FixedClock(DateTimeOffset.UtcNow.AddDays(14))).RunAsync(CancellationToken.None);
        (await db.AsMasterAsync("SELECT status FROM scheduling.sessions WHERE template_id = $1 AND local_date = $2", weeklyA, Day(60))).Should().Be("cancelled");
        (await db.AsMasterAsync("SELECT status FROM scheduling.sessions WHERE template_id = $1 AND local_date = $2", weeklyB, Day(60))).Should().Be("scheduled");
        await b.Closures.CreateAsync(b.Owner, new NewClosure(Day(58), Day(62), "חופשה", false, null), CancellationToken.None);
    }

    [Fact]
    public async Task Undo_NeverEndsAPassBeforeItStarts()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var s = await StudioAsync(db);
        var pass = await PassAsync(db, s, await PersonAsync(s, "noga"), 5, 12);
        var closed = await s.Closures.CreateAsync(s.Owner, new NewClosure(Day(10), Day(17), "חג", true, null), CancellationToken.None);
        (await EndAsync(db, pass)).Should().Be(Day(20));
        await db.AsMasterAsync("UPDATE scheduling.passes SET ends_on = $2 WHERE id = $1", pass, Day(9)); // something else took days off since

        (await s.Closures.UndoAsync(s.Owner, closed.Id, null, CancellationToken.None)).PassesShortened.Should().Be(1);

        (await EndAsync(db, pass)).Should().Be(Day(5));
    }

    [Fact]
    public async Task ExtendingPasses_GivesTheClosedDaysBack_LessTheFrozenOnes()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var s = await StudioAsync(db);
        var person = await PersonAsync(s, "noga");
        // Closed for eight days, day 10 to day 17, as in docs/44 section 4.
        var whole = await PassAsync(db, s, person, 0, 80);
        var endsInside = await PassAsync(db, s, person, 0, 12);
        var startsInside = await PassAsync(db, s, person, 16, 40);
        var frozen = await PassAsync(db, s, person, 0, 80);
        var frozenThroughout = await PassAsync(db, s, person, 0, 80);
        var endedBefore = await PassAsync(db, s, person, 0, 9);
        var startsAfter = await PassAsync(db, s, person, 18, 40);
        var voided = await PassAsync(db, s, person, 0, 80);
        await FreezeAsync(db, s, frozen, 8, 13);
        await FreezeAsync(db, s, frozenThroughout, 1, 30);
        await s.Passes.VoidAsync(s.Owner, voided, CancellationToken.None);

        (await s.Closures.PreviewAsync(s.Owner, Day(10), Day(17), CancellationToken.None)).Totals.Passes.Should().Be(4);
        var closed = await s.Closures.CreateAsync(s.Owner, new NewClosure(Day(10), Day(17), "חג", true, null), CancellationToken.None);

        closed.Summary!.PassesExtended.Should().Be(4);
        (await EndAsync(db, whole)).Should().Be(Day(88));
        (await EndAsync(db, endsInside)).Should().Be(Day(20), "three closed days, counted from the last closed day");
        (await EndAsync(db, startsInside)).Should().Be(Day(42));
        (await EndAsync(db, frozen)).Should().Be(Day(84), "the freeze already gave four of the eight back");
        (await EndAsync(db, frozenThroughout)).Should().Be(Day(80));
        (await EndAsync(db, endedBefore)).Should().Be(Day(9));
        (await EndAsync(db, startsAfter)).Should().Be(Day(40));
        (await EndAsync(db, voided)).Should().Be(Day(80));

        await s.Closures.UndoAsync(s.Owner, closed.Id, null, CancellationToken.None);
        (await EndAsync(db, whole)).Should().Be(Day(80));
        (await EndAsync(db, endsInside)).Should().Be(Day(12));
    }

    [Fact]
    public async Task Undo_ReopensTheClassesEmpty_AndTakesBackTheDays_ExceptWhereAPlaceNeedsThem()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var s = await StudioAsync(db);
        var (noga, _) = await MemberAsync(db, s, "noga");
        var ending = await WeeklyAsync(s, Day(11).DayOfWeek);
        var moving = await WeeklyAsync(s, Day(12).DayOfWeek);
        var left = (Guid)(await db.AsMasterAsync("SELECT id FROM scheduling.sessions WHERE template_id = $1 AND local_date = $2", moving, Day(12)))!;
        await s.Bookings.BookAsync(s.Owner, left, noga, CancellationToken.None);
        var closing = await SessionAsync(db, s, 10);
        await s.Bookings.BookAsync(s.Owner, closing, noga, CancellationToken.None);
        var holder = await PersonAsync(s, "holder");
        var waiter = await PersonAsync(s, "waiter");
        var holderPass = await PassAsync(db, s, holder, 0, 20);
        var waiterPass = await PassAsync(db, s, waiter, 0, 20);
        var idle = await PassAsync(db, s, await PersonAsync(s, "idle"), 0, 20);

        var closed = await s.Closures.CreateAsync(s.Owner, new NewClosure(Day(10), Day(12), "חג", true, Message), CancellationToken.None);
        // Valid only because of the three days that the closure gave.
        var inExtraDays = await SessionAsync(db, s, 22, capacity: 1);
        (await s.Bookings.BookAsync(s.Owner, inExtraDays, holder, CancellationToken.None)).Status.Should().Be("booked");
        (await s.Bookings.BookAsync(s.Owner, inExtraDays, waiter, CancellationToken.None)).Status.Should().Be("waitlisted");
        await db.AsMasterAsync("UPDATE scheduling.templates SET valid_until = $2 WHERE id = $1", ending, Day(5));
        await s.Timetable.UpdateTemplateAsync(s.Owner, moving, new TemplateChanges((int)Day(10).DayOfWeek, null, null, default, default, null, default), null, CancellationToken.None);

        var undone = await s.Closures.UndoAsync(s.Owner, closed.Id, new ClosureMessage("פתוחים בכל זאת", "אפשר להירשם"), CancellationToken.None);

        undone.Should().Be(new ClosureUndoneView(2, 2, 2));
        (await db.AsMasterAsync("SELECT status || ' ' || booked_count || ' ' || (closure_id IS NULL) FROM scheduling.sessions WHERE id = $1", closing)).Should().Be("scheduled 0 true");
        (await db.AsMasterAsync("SELECT status FROM scheduling.sessions WHERE template_id = $1 AND local_date = $2", ending, Day(11))).Should().Be("cancelled", "the weekly class ended before that day");
        (await db.AsMasterAsync("SELECT status FROM scheduling.sessions WHERE id = $1", left)).Should().Be("cancelled", "the weekly class moved to another weekday, which opens instead");
        (await db.AsMasterAsync("SELECT status FROM scheduling.sessions WHERE template_id = $1 AND local_date = $2", moving, Day(10))).Should().Be("scheduled");
        (await db.AsMasterAsync("SELECT status FROM scheduling.bookings WHERE session_id = $1", closing)).Should().Be("cancelled", "places are not restored");
        (await EndAsync(db, holderPass)).Should().Be(Day(23));
        (await EndAsync(db, waiterPass)).Should().Be(Day(23));
        (await EndAsync(db, idle)).Should().Be(Day(20));
        (await KindsAsync(db, noga)).Should().BeEquivalentTo("studio.closed", "studio.announcement");
        (await db.AsMasterAsync("SELECT count(*) FROM audit.audit_events WHERE action = 'studio.closure_undone' AND target_id = $1 AND (data ->> 'passesKept')::int = 2", closed.Id)).Should().Be(1L);
        (await s.Closures.ListAsync(s.Owner, Day(0), Day(30), CancellationToken.None)).Should().BeEmpty();

        (await CodeAsync(() => s.Closures.UndoAsync(s.Owner, closed.Id, null, CancellationToken.None))).Should().Be("closure.undone");
        (await CodeAsync(() => s.Closures.UndoAsync(s.Owner, Guid.CreateVersion7(), null, CancellationToken.None))).Should().Be("closure.not_found");
        await s.Closures.CreateAsync(s.Owner, new NewClosure(Day(10), Day(12), "חג", false, null), CancellationToken.None);
    }

    [Fact]
    public async Task Refusals_ChangeNothing()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var s = await StudioAsync(db);
        var (noga, _) = await MemberAsync(db, s, "noga");
        var session = await SessionAsync(db, s, 10);
        await s.Bookings.BookAsync(s.Owner, session, noga, CancellationToken.None);
        Task<ClosureView> Close(DateOnly? from, DateOnly? to, string? title = "חג", ClosureMessage? message = null) =>
            s.Closures.CreateAsync(s.Owner, new NewClosure(from, to, title, true, message), CancellationToken.None);

        (await CodeAsync(() => Close(Day(10), Day(10)))).Should().Be("closure.announcement_required");
        (await CodeAsync(() => Close(Day(10), Day(10), message: new("כותרת", " ")))).Should().Be("announcement.invalid");
        (await CodeAsync(() => Close(Day(-1), Day(3)))).Should().Be("startsOn.invalid");
        (await CodeAsync(() => Close(null, Day(3)))).Should().Be("startsOn.invalid");
        (await CodeAsync(() => Close(Day(366), Day(366)))).Should().Be("startsOn.invalid");
        (await CodeAsync(() => Close(Day(20), Day(19)))).Should().Be("endsOn.invalid");
        (await CodeAsync(() => Close(Day(20), Day(80)))).Should().Be("endsOn.invalid", "61 days");
        (await CodeAsync(() => Close(Day(20), Day(20), " "))).Should().Be("title.invalid");
        (await CodeAsync(() => Close(Day(20), Day(20), "שורה\nשנייה"))).Should().Be("title.invalid");
        (await db.AsMasterAsync("SELECT count(*) FROM scheduling.bookings WHERE status = 'booked'")).Should().Be(1L);
        (await db.AsMasterAsync("SELECT count(*) FROM scheduling.closures")).Should().Be(0L);
        (await db.AsMasterAsync("SELECT count(*) FROM notifications.announcements")).Should().Be(0L);

        await Close(Day(20), Day(79));
        (await CodeAsync(() => Close(Day(79), Day(81)))).Should().Be("closure.overlap");
        (await CodeAsync(() => s.Closures.PreviewAsync(s.Owner, Day(15), Day(20), CancellationToken.None))).Should().Be("closure.overlap");
        var today = await Close(Day(0), Day(0));
        (await CodeAsync(() => s.Closures.UndoAsync(s.Owner, today.Id, null, CancellationToken.None))).Should().Be("closure.started");
    }

    [Fact]
    public async Task TheMessage_IsNeverRefusedForTheDailyLimit_ButOverFiveHundredMembersNothingCloses()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var s = await StudioAsync(db);
        var announcements = new Platform.Modules.Notifications.Application.AnnouncementService(db, TimeProvider.System);
        for (var i = 0; i < 3; i++)
        {
            await announcements.SendAsync(s.Owner, "שלום", "גוף", CancellationToken.None);
        }

        await s.Closures.CreateAsync(s.Owner, new NewClosure(Day(10), Day(10), "חג", false, Message), CancellationToken.None);
        (await announcements.GetAllowanceAsync(s.Owner, CancellationToken.None)).SentToday.Should().Be(4, "it counts toward the day");

        await db.AsMasterAsync(
            """
            WITH n AS (SELECT g, gen_random_uuid() AS account, gen_random_uuid() AS membership FROM generate_series(1, 500) g),
            a AS (INSERT INTO identity.user_accounts (id, status, email, email_verified, identity_synced_at, created_at, updated_at)
                  SELECT account, 'active', 'e2e-' || g || '@example.com', true, now(), now(), now() FROM n),
            m AS (INSERT INTO organizations.memberships (organization_id, id, user_account_id, role, status, created_at, updated_at)
                  SELECT $1, membership, account, 'client', 'active', now(), now() FROM n)
            INSERT INTO people.people (organization_id, id, display_name, status, user_account_id, membership_id, source, created_at, updated_at)
            SELECT $1, gen_random_uuid(), 'member ' || g, 'active', account, membership, 'join_link', now(), now() FROM n
            """,
            s.Owner.OrganizationId);
        var session = await SessionAsync(db, s, 20);
        (await CodeAsync(() => s.Closures.CreateAsync(s.Owner, new NewClosure(Day(20), Day(20), "חג", false, Message), CancellationToken.None))).Should().Be("announcement.too_many_recipients");
        (await db.AsMasterAsync("SELECT status FROM scheduling.sessions WHERE id = $1", session)).Should().Be("scheduled");
        (await s.Closures.CreateAsync(s.Owner, new NewClosure(Day(20), Day(20), "חג", false, null), CancellationToken.None)).Summary!.Sessions.Should().Be(1, "without a message nobody is counted");
    }

    [Fact]
    public async Task AWeeklyClassAddedWhileTheStudioCloses_NeverStaysOpen_AndTwoClosuresNeverOverlap()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var s = await StudioAsync(db);

        for (var round = 0; round < 8; round++)
        {
            var first = Day(4 + (round * 6));
            var close = () => s.Closures.CreateAsync(s.Owner, new NewClosure(first, first.AddDays(5), "חג", false, null), CancellationToken.None);
            var results = await Task.WhenAll(
                Task.Run(() => CodeAsync(close)),
                Task.Run(() => CodeAsync(close)),
                Task.Run(() => CodeAsync(() => WeeklyAsync(s, first.DayOfWeek))));

            results.Count(code => code == "closure.overlap").Should().Be(1, "one of two equal closures wins");
        }

        (await db.AsMasterAsync("SELECT count(*) FROM scheduling.sessions s JOIN scheduling.closures c ON s.local_date BETWEEN c.starts_on AND c.ends_on WHERE s.status = 'scheduled'")).Should().Be(0L);
    }

    [Fact]
    public async Task ADeadlockWithAMemberWhoCancels_IsRetried()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var s = await StudioAsync(db);
        var (noga, _) = await MemberAsync(db, s, "noga");
        var session = await SessionAsync(db, s, 10);
        var booking = await s.Bookings.BookAsync(s.Owner, session, noga, CancellationToken.None);

        // What a member's cancellation does: the booking first, then the class.
        await using var member = new NpgsqlConnection(db.ConnectionString(DatabaseRole.Application));
        await member.OpenAsync();
        await using var transaction = await member.BeginTransactionAsync();
        await RunAsync(member, "SELECT set_config('app.organization_id', $1, true)", s.Owner.OrganizationId.ToString());
        await RunAsync(member, "SELECT 1 FROM scheduling.bookings WHERE id = $1 FOR UPDATE", booking.Id);
        var closing = Task.Run(() => s.Closures.CreateAsync(s.Owner, new NewClosure(Day(10), Day(10), "חג", false, Message), CancellationToken.None));
        while ((long)(await db.AsMasterAsync("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'"))! == 0)
        {
            closing.IsCompleted.Should().BeFalse("it must wait for the booking");
            await Task.Delay(20);
        }

        await RunAsync(member, "SELECT 1 FROM scheduling.sessions WHERE id = $1 FOR UPDATE", session);
        await transaction.CommitAsync();

        (await closing).Summary!.Booked.Should().Be(1);
        (await KindsAsync(db, noga)).Should().Equal(["studio.closed"], "the attempt that failed left nothing behind");
    }

    private static async Task RunAsync(NpgsqlConnection connection, string sql, object value)
    {
        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.Add(new NpgsqlParameter { Value = value });
        await command.ExecuteNonQueryAsync();
    }

    /// <summary>The problem's code, or an empty string when it went through.</summary>
    private static async Task<string> CodeAsync<T>(Func<Task<T>> run)
    {
        try
        {
            await run();
            return string.Empty;
        }
        catch (DomainRuleViolationException problem)
        {
            return problem.Code;
        }
    }

    private static async Task<string[]> KindsAsync(MigratedDatabase db, Guid person) =>
        (string[])(await db.AsMasterAsync("SELECT coalesce(array_agg(kind ORDER BY created_at, id), '{}') FROM notifications.inbox_items WHERE person_id = $1 AND kind LIKE 'studio.%'", person))!;

    private static async Task<DateOnly> EndAsync(MigratedDatabase db, Guid pass) => (DateOnly)(await db.AsMasterAsync("SELECT ends_on FROM scheduling.passes WHERE id = $1", pass))!;

    private sealed record Studio(TenantContext Owner, PeopleService People, PassService Passes, BookingService Bookings, TimetableService Timetable, ClosureService Closures, Guid ClassType, Guid Card);

    private static DateOnly Day(int fromToday) => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, Israel).DateTime).AddDays(fromToday);

    private static async Task<Studio> StudioAsync(MigratedDatabase db, string name = "main")
    {
        var id = Guid.CreateVersion7();
        await db.AsMasterAsync(
            "INSERT INTO identity.user_accounts (id, status, email, email_verified, identity_synced_at, created_at, updated_at) VALUES ($1, 'active', $2, true, now(), now(), now())",
            id, $"owner-{name}@example.com");
        var studio = await new OrganizationService(db).CreateAsync(new AccountSnapshot(id, AccountStatus.Active, true), new NewOrganization(name, $"studio-{name}", null, null), "c", CancellationToken.None);
        var membership = (await new MembershipDirectory(db).FindAsync(id, studio.Id, CancellationToken.None))!;
        var owner = new TenantContext(studio.Id, id, membership.MembershipId, MembershipRole.Owner, OrganizationStatus.Active, "test");
        var timetable = new TimetableService(db, TimeProvider.System);
        var passes = new PassService(db, TimeProvider.System);
        var classType = await timetable.CreateClassTypeAsync(owner, new NewClassType("פילאטיס", "pilates", "rose", 50, null), CancellationToken.None);
        var card = await passes.CreateProductAsync(owner, new NewPassProduct("punch_card", "כרטיסיית 10", 10, 90, null, null, null), CancellationToken.None);
        return new Studio(owner, new PeopleService(db), passes, new BookingService(db, TimeProvider.System), timetable, new ClosureService(db, TimeProvider.System), classType.Id, card.Id);
    }

    private static async Task<Guid> PersonAsync(Studio s, string name) =>
        (await s.People.CreateAsync(s.Owner, new NewPerson(name, null, null, null, $"{name}@example.com", null), CancellationToken.None)).Person.Id;

    private static async Task<Guid> GrantAsync(Studio s, Guid person) => (await s.Passes.GrantAsync(s.Owner, person, new NewPass(s.Card, null, null), CancellationToken.None)).Id;

    /// <summary>A member with a login and a punch card of ten.</summary>
    private static async Task<(Guid Person, Guid Pass)> MemberAsync(MigratedDatabase db, Studio s, string name)
    {
        var person = await PersonAsync(s, name);
        var account = Guid.CreateVersion7();
        var membership = Guid.CreateVersion7();
        await db.AsMasterAsync(
            "INSERT INTO identity.user_accounts (id, status, email, email_verified, identity_synced_at, created_at, updated_at) VALUES ($1, 'active', $2, true, now(), now(), now())",
            account, $"{name}@example.com");
        await db.AsMasterAsync(
            "INSERT INTO organizations.memberships (organization_id, id, user_account_id, role, status, created_at, updated_at) VALUES ($1, $2, $3, 'client', 'active', now(), now())",
            s.Owner.OrganizationId, membership, account);
        await db.AsMasterAsync("UPDATE people.people SET user_account_id = $1, membership_id = $2 WHERE id = $3", account, membership, person);
        return (person, await GrantAsync(s, person));
    }

    private static async Task<Guid> PassAsync(MigratedDatabase db, Studio s, Guid person, int startsIn, int endsIn)
    {
        var pass = await GrantAsync(s, person);
        await db.AsMasterAsync("UPDATE scheduling.passes SET starts_on = $2, ends_on = $3 WHERE id = $1", pass, Day(startsIn), Day(endsIn));
        return pass;
    }

    private static async Task FreezeAsync(MigratedDatabase db, Studio s, Guid pass, int from, int to) =>
        await db.AsMasterAsync(
            "INSERT INTO scheduling.pass_freezes (organization_id, id, pass_id, starts_on, ends_on, created_by, created_at) VALUES ($1, $2, $3, $4, $5, $6, now())",
            s.Owner.OrganizationId, Guid.CreateVersion7(), pass, Day(from), Day(to), s.Owner.MembershipId);

    private static async Task<Guid> WeeklyAsync(Studio s, DayOfWeek weekday) =>
        (await s.Timetable.CreateTemplateAsync(s.Owner, new NewTemplate(s.ClassType, (int)weekday, new TimeOnly(18, 0), null, null, null, 8, null, null), CancellationToken.None)).Template.Id;

    private static async Task<Guid> SessionAsync(MigratedDatabase db, Studio s, int day, int capacity = 8)
    {
        var id = Guid.CreateVersion7();
        var startsAt = new DateTimeOffset(Day(day).ToDateTime(new TimeOnly(12, 0)), Israel.GetUtcOffset(Day(day).ToDateTime(new TimeOnly(12, 0)))).ToUniversalTime();
        await db.AsMasterAsync(
            "INSERT INTO scheduling.sessions (organization_id, id, local_date, class_type_id, starts_at, ends_at, capacity, status, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, 'scheduled', now(), now())",
            s.Owner.OrganizationId, id, Day(day), s.ClassType, startsAt, startsAt.AddMinutes(50), capacity);
        return id;
    }

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }
}
