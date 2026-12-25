using DbUp.Engine.Output;
using FluentAssertions;
using Npgsql;
using Tempo.DatabaseMigrator;
using Xunit;

namespace Tempo.IntegrationTests.DatabaseMigrator;

/// <summary>
/// Runs the real migrator against PostgreSQL 18, the version Neon runs (status page blockers 2 and
/// 3): role bootstrap as the master user, then DbUp as the least-privileged
/// migrator role, with the journal in the migrator-owned `platform` schema.
/// </summary>
public sealed class MigrationRunnerTests(PostgresFixture postgres) : IClassFixture<PostgresFixture>
{
    private static (string Username, string Password) Role(string name) => (name, Guid.NewGuid().ToString("N"));

    private async Task<(DatabaseEndpoint Endpoint, MigrationResult Result)> MigrateFreshDatabaseAsync()
    {
        var database = await postgres.CreateDatabaseAsync();
        var endpoint = new DatabaseEndpoint(postgres.Host, postgres.Port, database, SslMode.Disable);
        var result = await MigrationRunner.RunAsync(
            endpoint, postgres.Master, Role("tempo_app"), Role("tempo_platform"), Role("tempo_migrator"), new NullUpgradeLog(), CancellationToken.None);
        return (endpoint, result);
    }

    [Fact]
    public async Task RunAsync_OnFreshPostgres18_AppliesEveryScriptAndJournalsThemInPlatformSchema()
    {
        var (endpoint, result) = await MigrateFreshDatabaseAsync();

        result.Successful.Should().BeTrue();
        result.AppliedScripts.Should().HaveCount(47);
        result.AppliedScripts[0].Should().EndWith("0001_baseline.sql");
        result.AppliedScripts[1].Should().EndWith("0002_identity_organizations_audit.sql");
        result.AppliedScripts[2].Should().EndWith("0003_join_attempts.sql");
        result.AppliedScripts[3].Should().EndWith("0004_tripwires.sql");
        result.AppliedScripts[4].Should().EndWith("0005_authorization_people.sql");
        result.AppliedScripts[5].Should().EndWith("0006_repair_role_assignments.sql");
        result.AppliedScripts[6].Should().EndWith("0007_account_mfa.sql");
        result.AppliedScripts[7].Should().EndWith("0008_invitation_person.sql");
        result.AppliedScripts[8].Should().EndWith("0009_billing.sql");
        result.AppliedScripts[9].Should().EndWith("0010_scheduling.sql");
        result.AppliedScripts[10].Should().EndWith("0011_moves_messages_retention.sql");
        result.AppliedScripts[11].Should().EndWith("0012_pass_freezes.sql");
        result.AppliedScripts[12].Should().EndWith("0013_operator_notes_and_policies.sql");
        result.AppliedScripts[13].Should().EndWith("0014_notifications_delivery.sql");
        result.AppliedScripts[14].Should().EndWith("0015_notification_templates.sql");
        result.AppliedScripts[15].Should().EndWith("0016_announcements.sql");
        result.AppliedScripts[16].Should().EndWith("0017_member_goals.sql");
        result.AppliedScripts[17].Should().EndWith("0018_health_declarations.sql");
        result.AppliedScripts[18].Should().EndWith("0019_end_weekly_class_before_it_starts.sql");
        result.AppliedScripts[19].Should().EndWith("0020_role_assignment_scope.sql");
        result.AppliedScripts[20].Should().EndWith("0021_reports_view.sql");
        result.AppliedScripts[21].Should().EndWith("0022_account_deletion.sql");
        result.AppliedScripts[22].Should().EndWith("0023_organization_removal.sql");
        result.AppliedScripts[23].Should().EndWith("0024_people_import.sql");
        result.AppliedScripts[24].Should().EndWith("0025_tags_and_notes.sql");
        result.AppliedScripts[25].Should().EndWith("0026_room_spots.sql");
        result.AppliedScripts[26].Should().EndWith("0027_buddies.sql");
        result.AppliedScripts[27].Should().EndWith("0028_media_profiles_notes.sql");
        result.AppliedScripts[28].Should().EndWith("0029_checkin.sql");
        result.AppliedScripts[29].Should().EndWith("0030_checkin_attempt_limits.sql");
        result.AppliedScripts[30].Should().EndWith("0031_checkin_secret_encrypted.sql");
        result.AppliedScripts[31].Should().EndWith("0032_brands.sql");
        result.AppliedScripts[32].Should().EndWith("0033_drop_plain_checkin_secret.sql");
        result.AppliedScripts[33].Should().EndWith("0034_marketing_stage_a.sql");
        result.AppliedScripts[34].Should().EndWith("0035_marketing_stage_b.sql");
        result.AppliedScripts[35].Should().EndWith("0036_share_links_by_intent.sql");
        result.AppliedScripts[36].Should().EndWith("0037_rate_counters.sql");
        result.AppliedScripts[37].Should().EndWith("0038_booking_cancelled_at.sql");
        result.AppliedScripts[38].Should().EndWith("0039_attended_bookings_index.sql");
        result.AppliedScripts[39].Should().EndWith("0040_identity_row_level_security.sql");
        result.AppliedScripts[40].Should().EndWith("0041_pass_source.sql");
        result.AppliedScripts[41].Should().EndWith("0042_profiles_email_active_only.sql");
        result.AppliedScripts[42].Should().EndWith("0043_memberships_policy_per_command.sql");
        result.AppliedScripts[43].Should().EndWith("0044_platform_role_reads_only_what_it_uses.sql");
        result.AppliedScripts[44].Should().EndWith("0045_terms_acceptances.sql");
        result.AppliedScripts[45].Should().EndWith("0046_organization_contact.sql");
        result.AppliedScripts[46].Should().EndWith("0047_studio_closures.sql");

        await using var connection = postgres.ConnectAsMaster(endpoint.DatabaseName);
        await connection.OpenAsync();

        (await ScalarAsync<string>(connection, "SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname = 'platform'"))
            .Should().Be("tempo_migrator", "the migrator owns the schema that holds its journal");
        (await ScalarAsync<long>(connection, "SELECT count(*) FROM platform.schema_versions"))
            .Should().Be(47);
        (await ScalarAsync<string>(connection, "SELECT to_regclass('public.schemaversions')::text"))
            .Should().BeNull("DbUp's default journal in public is not used");
        (await ScalarAsync<string>(connection, "SELECT pg_get_indexdef('scheduling.ix_bookings_person_attended'::regclass)"))
            .Should().Contain("(organization_id, person_id) INCLUDE (session_id) WHERE (status = 'attended'::text)", "0039: the members-at-risk report reads attended visits by member (board #511, K4)");
    }

    [Fact]
    public async Task RunAsync_Twice_SecondRunAppliesNothing()
    {
        var (endpoint, _) = await MigrateFreshDatabaseAsync();

        var second = await MigrationRunner.RunAsync(
            endpoint, postgres.Master, Role("tempo_app"), Role("tempo_platform"), Role("tempo_migrator"), new NullUpgradeLog(), CancellationToken.None);

        second.Successful.Should().BeTrue();
        second.AppliedScripts.Should().BeEmpty();
    }

    [Fact]
    public async Task RunAsync_After0039sIndexWasBuiltConcurrentlyByHand_SkipsItAndJournalsTheScript()
    {
        // Production with history builds the index CONCURRENTLY before the migrator runs (DbUp's one transaction
        // can't), so 0039 must not fail on an index that already exists (docs/claude-memory/database-neon.md).
        var database = await postgres.CreateDatabaseAsync();
        var endpoint = new DatabaseEndpoint(postgres.Host, postgres.Port, database, SslMode.Disable);
        var (app, platform, migrator) = (Role("tempo_app"), Role("tempo_platform"), Role("tempo_migrator"));
        var upTo0038 = await MigrationRunner.RunAsync(
            endpoint, postgres.Master, app, platform, migrator, new NullUpgradeLog(), CancellationToken.None,
            script => string.CompareOrdinal(script.Split('.')[^2], "0039") < 0);
        upTo0038.AppliedScripts.Should().HaveCount(38);

        await using var connection = postgres.ConnectAsMaster(database);
        await connection.OpenAsync();
        await using (var build = new NpgsqlCommand(
            "CREATE INDEX CONCURRENTLY ix_bookings_person_attended ON scheduling.bookings (organization_id, person_id) INCLUDE (session_id) WHERE status = 'attended'",
            connection))
        {
            await build.ExecuteNonQueryAsync();
        }

        var rest = await MigrationRunner.RunAsync(
            endpoint, postgres.Master, app, platform, migrator, new NullUpgradeLog(), CancellationToken.None);

        rest.Successful.Should().BeTrue();
        rest.AppliedScripts[0].Should().EndWith("0039_attended_bookings_index.sql", "the later scripts follow it");
        (await ScalarAsync<long>(connection, "SELECT count(*) FROM pg_indexes WHERE indexname = 'ix_bookings_person_attended'"))
            .Should().Be(1);
    }

    [Fact]
    public async Task RunAsync_AsNonSuperuserMaster_BootstrapsAndMigrates()
    {
        // Neon and Aurora hand out a CREATEROLE master, not a superuser. Role
        // names are cluster-wide, so they are unique to this test: roles made
        // by the superuser in other tests would not be this master's to alter.
        var (database, master) = await postgres.CreateManagedMasterDatabaseAsync();
        var suffix = master.Username["tempo_master_".Length..];
        var endpoint = new DatabaseEndpoint(postgres.Host, postgres.Port, database, SslMode.Disable);

        var result = await MigrationRunner.RunAsync(
            endpoint, master, Role($"tempo_app_{suffix}"), Role($"tempo_platform_{suffix}"), Role($"tempo_migrator_{suffix}"), new NullUpgradeLog(), CancellationToken.None);

        result.Successful.Should().BeTrue();
        result.AppliedScripts.Should().HaveCount(47);

        await using var connection = postgres.ConnectAsMaster(database);
        await connection.OpenAsync();
        (await ScalarAsync<string>(connection, "SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname = 'platform'"))
            .Should().Be($"tempo_migrator_{suffix}");
    }

    [Fact]
    public async Task RunAsync_RequiringSslAgainstServerWithoutTls_Fails()
    {
        var database = await postgres.CreateDatabaseAsync();
        var endpoint = new DatabaseEndpoint(postgres.Host, postgres.Port, database, SslMode.Require);

        var run = () => MigrationRunner.RunAsync(
            endpoint, postgres.Master, Role("tempo_app"), Role("tempo_platform"), Role("tempo_migrator"), new NullUpgradeLog(), CancellationToken.None);

        // The endpoint's SSL mode reaches the connection: the deployed
        // migrator's Require is honored, not silently downgraded.
        await run.Should().ThrowAsync<NpgsqlException>();
    }

    private static async Task<T?> ScalarAsync<T>(NpgsqlConnection connection, string sql)
    {
        await using var command = new NpgsqlCommand(sql, connection);
        var value = await command.ExecuteScalarAsync();
        return value is null or DBNull ? default : (T)value;
    }
}
