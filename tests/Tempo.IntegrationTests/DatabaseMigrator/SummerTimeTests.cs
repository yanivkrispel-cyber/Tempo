using System.Globalization;
using FluentAssertions;
using Tempo.IntegrationTests.Api;
using Tempo.Platform.BuildingBlocks.Tenancy;
using Tempo.Platform.Modules.Notifications.Application;
using Tempo.Platform.Modules.Notifications.Infrastructure;
using Tempo.Platform.Modules.Organizations.Application;
using Tempo.Platform.Modules.Organizations.Infrastructure;
using Tempo.Platform.Modules.People.Application;
using Tempo.Platform.Modules.Scheduling.Application;
using Xunit;

namespace Tempo.IntegrationTests.DatabaseMigrator;

/// <summary>
/// The week the pilot's clocks change (board #746 K6): on Friday 2027-03-26 at 02:00 Israel goes from +02:00 to
/// +03:00. Times below are UTC, with the local time next to them.
/// </summary>
public sealed class SummerTimeTests(PostgresFixture postgres) : IClassFixture<PostgresFixture>
{
    private const int Sunday = 0;
    private const int Thursday = 4;
    private const int Friday = 5;
    private static readonly DateOnly ChangeDay = new(2027, 3, 26);

    [Fact]
    public async Task WeeklyClasses_KeepTheirLocalHour_BeforeAndAfter()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var (owner, _, _) = await StudioWithMemberAsync(db);
        var timetable = new TimetableService(db, new FixedClock(Utc("2027-03-17T10:00:00Z")));

        await WeeklyAsync(timetable, owner, Thursday, new TimeOnly(17, 30));
        await WeeklyAsync(timetable, owner, Friday, new TimeOnly(8, 0));
        await WeeklyAsync(timetable, owner, Sunday, new TimeOnly(7, 0));
        var sessions = await timetable.ListSessionsAsync(owner, new SessionQuery(new DateOnly(2027, 3, 18), new DateOnly(2027, 4, 2), null, null), CancellationToken.None);

        sessions.OrderBy(s => s.StartsAt).Select(s => (s.LocalDate.ToString("MM-dd", CultureInfo.InvariantCulture), s.StartsAt.UtcDateTime.ToString("MM-dd HH:mm", CultureInfo.InvariantCulture))).Should().Equal(
            ("03-18", "03-18 15:30"), // Thursday 17:30, +02:00
            ("03-19", "03-19 06:00"), // Friday 08:00
            ("03-21", "03-21 05:00"), // Sunday 07:00
            ("03-25", "03-25 15:30"),
            ("03-26", "03-26 05:00"), // the change day: 08:00 is now +03:00
            ("03-28", "03-28 04:00"),
            ("04-01", "04-01 14:30"),
            ("04-02", "04-02 05:00"));
        sessions.Should().OnlyContain(s => s.EndsAt - s.StartsAt == TimeSpan.FromMinutes(50));
    }

    [Fact]
    public async Task TheEightWeekHorizon_MovesAtLocalMidnight_OnBothOffsets()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var (owner, _, _) = await StudioWithMemberAsync(db);
        var timetable = new TimetableService(db, new FixedClock(Utc("2027-03-25T12:00:00Z")));
        await WeeklyAsync(timetable, owner, Friday, new TimeOnly(8, 0));
        await WeeklyAsync(timetable, owner, Sunday, new TimeOnly(7, 0));
        var last = async () => ((DateOnly)(await db.AsMasterAsync("SELECT max(local_date) FROM scheduling.sessions"))!).ToString("MM-dd", CultureInfo.InvariantCulture);
        (await last()).Should().Be("05-16", "56 days from Thursday 03-25 end on Thursday 05-20");

        // The change night, still +02:00 at midnight.
        (await JobAsync(db, "2027-03-25T21:59:00Z")).Should().Be(0, "23:59 on Thursday");
        (await JobAsync(db, "2027-03-25T22:00:00Z")).Should().Be(1, "00:00 on Friday 03-26 brings Friday 05-21");
        (await last()).Should().Be("05-21");

        // Two nights later midnight is an hour earlier in UTC.
        (await JobAsync(db, "2027-03-27T20:59:00Z")).Should().Be(0, "23:59 on Saturday");
        (await JobAsync(db, "2027-03-27T21:00:00Z")).Should().Be(1, "00:00 on Sunday 03-28 brings Sunday 05-23");
        (await last()).Should().Be("05-23");

        (await db.AsMasterAsync("SELECT count(*) FROM scheduling.sessions WHERE local_date = '2027-03-26'")).Should().Be(1L, "the short day has its class once");
    }

    [Fact]
    public async Task Reminders_FireAtTheRightUtc()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var (owner, _, person) = await StudioWithMemberAsync(db);
        // 17:30 local on each day; the default reminders are 18:00 the evening before, and two hours ahead.
        await PlaceAsync(db, owner, person, new DateOnly(2027, 3, 25), Utc("2027-03-25T15:30:00Z"), "booked");
        await PlaceAsync(db, owner, person, ChangeDay, Utc("2027-03-26T14:30:00Z"), "booked");
        await PlaceAsync(db, owner, person, new DateOnly(2027, 3, 27), Utc("2027-03-27T14:30:00Z"), "booked");

        (await RemindAsync(db, "2027-03-25T13:29:00Z")).Should().Be((0, 0), "15:29 local, +02:00");
        (await RemindAsync(db, "2027-03-25T13:30:00Z")).Should().Be((0, 1), "two hours before Thursday's class");
        (await RemindAsync(db, "2027-03-25T15:59:00Z")).Should().Be((0, 0), "17:59 on the evening before the change");
        (await RemindAsync(db, "2027-03-25T16:00:00Z")).Should().Be((1, 0), "18:00: Friday's class is tomorrow");

        (await RemindAsync(db, "2027-03-26T12:29:00Z")).Should().Be((0, 0), "15:29 local, now +03:00");
        (await RemindAsync(db, "2027-03-26T12:30:00Z")).Should().Be((0, 1), "two hours before Friday's class");
        (await RemindAsync(db, "2027-03-26T14:59:00Z")).Should().Be((0, 0), "17:59");
        (await RemindAsync(db, "2027-03-26T15:00:00Z")).Should().Be((1, 0), "18:00: Saturday's class is tomorrow");
        (await RemindAsync(db, "2027-03-26T16:00:00Z")).Should().Be((0, 0), "the hour that used to be 18:00 sends nothing twice");
    }

    [Fact]
    public async Task APushHeldOverTheChangeNight_LeavesAtEightLocal()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var (owner, _, person) = await StudioWithMemberAsync(db);
        await db.AsMasterAsync(
            "INSERT INTO notifications.push_subscriptions (organization_id, id, person_id, endpoint, p256dh, auth, device_label, created_at) VALUES ($1, $2, $3, 'https://push.example.com/dst', 'key', 'auth', 'phone', now())",
            owner.OrganizationId, Guid.CreateVersion7(), person);
        var nextAttempt = async (string at) =>
        {
            var request = Guid.CreateVersion7();
            await db.AsMasterAsync(
                "INSERT INTO notifications.requests (organization_id, id, kind, person_id, subject_type, subject_id, dedupe_key, created_at) VALUES ($1, $2, 'reminder.pass_ending', $3, 'pass', $2, $2::text, $4)",
                owner.OrganizationId, request, person, Utc(at));
            await new NotificationDeliveryJob(db, new FixedClock(Utc(at)), _ => Task.FromResult<IPushSender?>(new ScriptedPush(PushOutcome.Accepted))).RunAsync(CancellationToken.None);
            return new DateTimeOffset((DateTime)(await db.AsMasterAsync("SELECT next_attempt_at FROM notifications.deliveries WHERE request_id = $1", request))!);
        };

        // Quiet hours are 22:00 to 08:00 by default.
        (await nextAttempt("2027-03-24T21:00:00Z")).Should().Be(Utc("2027-03-25T06:00:00Z"), "08:00 on Thursday, +02:00");
        (await nextAttempt("2027-03-25T21:00:00Z")).Should().Be(Utc("2027-03-26T05:00:00Z"), "08:00 on Friday, after an hour that did not exist");
        (await nextAttempt("2027-03-26T00:30:00Z")).Should().Be(Utc("2027-03-26T05:00:00Z"), "asked at 03:30, right after the change");
    }

    [Fact]
    public async Task TodayAndTheStreak_FollowTheLocalWeek_AcrossTheChange()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var (owner, member, person) = await StudioWithMemberAsync(db);
        await PlaceAsync(db, owner, person, new DateOnly(2027, 3, 18), Utc("2027-03-18T15:30:00Z"), "attended");
        await PlaceAsync(db, owner, person, ChangeDay, Utc("2027-03-26T05:00:00Z"), "attended");
        await PlaceAsync(db, owner, person, new DateOnly(2027, 3, 28), Utc("2027-03-28T04:00:00Z"), "booked");
        var at = (string now) => new ProgressService(db, new FixedClock(Utc(now))).GetMineAsync(member, CancellationToken.None);

        var saturday = await at("2027-03-27T20:59:00Z"); // 23:59 on Saturday
        saturday.StreakWeeks.Should().Be(2);
        saturday.Weeks![^1].WeekStart.Should().Be(new DateOnly(2027, 3, 21));
        (saturday.Weeks[^1].Attended, saturday.Weeks[^1].Booked).Should().Be((1, 0), "Sunday's place is next week's");

        var sunday = await at("2027-03-27T21:00:00Z"); // 00:00 on Sunday, still 23:00 by winter time
        sunday.StreakWeeks.Should().Be(2, "the new week has no class yet, and that breaks nothing");
        sunday.Weeks![^1].WeekStart.Should().Be(new DateOnly(2027, 3, 28));
        (sunday.Weeks[^1].Attended, sunday.Weeks[^1].Booked).Should().Be((0, 1));

        await db.AsMasterAsync("UPDATE scheduling.bookings SET status = 'attended' WHERE status = 'booked'");
        (await at("2027-03-28T06:00:00Z")).StreakWeeks.Should().Be(3);
        (await at("2027-03-31T20:59:00Z")).Month.Should().Be("2027-03", "23:59 on the 31st");
        (await at("2027-03-31T21:00:00Z")).Month.Should().Be("2027-04", "midnight, +03:00");
    }

    private static DateTimeOffset Utc(string value) => DateTimeOffset.Parse(value, CultureInfo.InvariantCulture);

    private static async Task WeeklyAsync(TimetableService timetable, TenantContext owner, int weekday, TimeOnly start)
    {
        var classType = await timetable.CreateClassTypeAsync(owner, new NewClassType($"Pilates {weekday}", "pilates", "rose", 50, null), CancellationToken.None);
        await timetable.CreateTemplateAsync(owner, new NewTemplate(classType.Id, weekday, start, null, null, null, 8, null, null), CancellationToken.None);
    }

    private static async Task<int> JobAsync(MigratedDatabase db, string now) =>
        (await new SchedulingDailyJob(db, new FixedClock(Utc(now))).RunAsync(CancellationToken.None)).Sessions;

    private static async Task<(int Tomorrow, int Soon)> RemindAsync(MigratedDatabase db, string now)
    {
        var run = await new ReminderJob(db, new FixedClock(Utc(now))).RunAsync(CancellationToken.None);
        return (run.ClassTomorrow, run.ClassSoon);
    }

    private static async Task<(TenantContext Owner, TenantContext Member, Guid Person)> StudioWithMemberAsync(MigratedDatabase db)
    {
        var ownerAccount = await AccountAsync(db, "owner@example.com");
        var studio = await new OrganizationService(db).CreateAsync(new AccountSnapshot(ownerAccount, AccountStatus.Active, true), new NewOrganization("Main", "studio-main", null, null), "c", CancellationToken.None);
        var membership = (await new MembershipDirectory(db).FindAsync(ownerAccount, studio.Id, CancellationToken.None))!;
        var owner = new TenantContext(studio.Id, ownerAccount, membership.MembershipId, MembershipRole.Owner, OrganizationStatus.Active, "test");

        var account = await AccountAsync(db, "member@example.com");
        var membershipId = Guid.CreateVersion7();
        await db.AsMasterAsync(
            "INSERT INTO organizations.memberships (organization_id, id, user_account_id, role, status, created_at, updated_at) VALUES ($1, $2, $3, 'client', 'active', now(), now())",
            studio.Id, membershipId, account);
        var person = (await new PeopleService(db).CreateAsync(owner, new NewPerson("דנה", null, null, null, "member@example.com", null), CancellationToken.None)).Person.Id;
        await db.AsMasterAsync("UPDATE people.people SET user_account_id = $1, membership_id = $2 WHERE id = $3", account, membershipId, person);
        return (owner, new TenantContext(studio.Id, account, membershipId, MembershipRole.Client, OrganizationStatus.Active, "test"), person);
    }

    private static async Task<Guid> AccountAsync(MigratedDatabase db, string email)
    {
        var id = Guid.CreateVersion7();
        await db.AsMasterAsync(
            "INSERT INTO identity.user_accounts (id, status, email, email_verified, identity_synced_at, created_at, updated_at) VALUES ($1, 'active', $2, true, now(), now(), now())",
            id, email);
        return id;
    }

    /// <summary>A class that starts at <paramref name="startsAt"/> and the person's place on it, taken long before.</summary>
    private static async Task PlaceAsync(MigratedDatabase db, TenantContext owner, Guid person, DateOnly localDate, DateTimeOffset startsAt, string status)
    {
        var classType = await new TimetableService(db, TimeProvider.System).CreateClassTypeAsync(owner, new NewClassType($"Pilates {localDate:MMdd}", "pilates", "rose", 50, null), CancellationToken.None);
        var session = Guid.CreateVersion7();
        await db.AsMasterAsync(
            "INSERT INTO scheduling.sessions (organization_id, id, local_date, class_type_id, starts_at, ends_at, capacity, status, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, 8, 'scheduled', now(), now())",
            owner.OrganizationId, session, localDate, classType.Id, startsAt, startsAt.AddMinutes(50));
        await db.AsMasterAsync(
            "INSERT INTO scheduling.bookings (organization_id, id, session_id, person_id, status, booked_by, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $7)",
            owner.OrganizationId, Guid.CreateVersion7(), session, person, status, owner.MembershipId, startsAt.AddDays(-7));
    }

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }
}
