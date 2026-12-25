using DbUp.Engine.Output;
using FluentAssertions;
using Npgsql;
using Tempo.DatabaseMigrator;
using Xunit;

namespace Tempo.IntegrationTests.DatabaseMigrator;

/// <summary>
/// SR-16 (#565, migration 0044): `tempo_platform` runs in the API Lambda, which holds the health key, so it reads
/// only what its own code reads in `people`, `scheduling` and `notifications`: the retention job, the tripwire, the
/// reminder, delivery and daily scheduling jobs, the public studio directory and the operator console.
/// </summary>
public sealed class PlatformRoleReadsTests(PostgresFixture postgres) : IClassFixture<PostgresFixture>
{
    private const string InsufficientPrivilege = "42501";

    // Whole tables the platform role reads, by the code that runs as it.
    private static readonly string[] ReadableTables =
    [
        "notifications.announcements", // retention
        "notifications.deliveries", // delivery, retention
        "notifications.inbox_items", // delivery, retention
        "notifications.preferences", // delivery
        "notifications.push_subscriptions", // delivery
        "notifications.quiet_hours", // delivery
        "notifications.reminder_switches", // reminders
        "notifications.requests", // delivery, reminders, retention
        "notifications.studio_settings", // delivery, reminders
        "notifications.templates", // notification texts
        "scheduling.booking_policies", // daily materialize
        "scheduling.bookings", // reminders, daily job
        "scheduling.class_types", // delivery, notification texts
        "scheduling.pass_freezes", // notification texts
        "scheduling.passes", // reminders, notification texts
        "scheduling.rooms", // notification texts
        "scheduling.sessions", // reminders, delivery, daily job
        "scheduling.templates" // daily materialize
    ];

    // Tables the platform role reads only some columns of.
    private static readonly string[] PeopleColumns = ["display_name", "id", "membership_id", "organization_id", "status"];
    private static readonly string[] HealthDeclarationColumns = ["superseded_at"];
    private static readonly string[] ClosureColumns = ["ends_on", "id", "organization_id", "starts_on", "status"]; // daily materialize

    [Fact]
    public async Task Platform_ReadsOnlyTheTablesItsCodeReads()
    {
        var database = await MigrateAsync();
        await using var connection = postgres.ConnectAsMaster(database);
        await connection.OpenAsync();

        var tables = await ListAsync(
            connection,
            """
            SELECT n.nspname || '.' || c.relname
            FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname IN ('people', 'scheduling', 'notifications') AND c.relkind IN ('r', 'p', 'v')
              AND has_table_privilege('tempo_platform', c.oid, 'SELECT')
            ORDER BY 1
            """);

        tables.Should().Equal(ReadableTables);
    }

    [Theory]
    [InlineData("people.people")]
    [InlineData("people.health_declarations")]
    [InlineData("scheduling.closures")]
    public async Task Platform_ReadsOnlyTheColumnsItsCodeReads(string table)
    {
        var database = await MigrateAsync();
        await using var connection = postgres.ConnectAsMaster(database);
        await connection.OpenAsync();

        var columns = await ListAsync(
            connection,
            """
            SELECT a.attname
            FROM pg_attribute a
            WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped
              AND has_column_privilege('tempo_platform', a.attrelid, a.attnum, 'SELECT')
            ORDER BY 1
            """,
            table);

        columns.Should().Equal(table switch
        {
            "people.people" => PeopleColumns,
            "scheduling.closures" => ClosureColumns,
            _ => HealthDeclarationColumns
        });
    }

    [Theory]
    [InlineData("SELECT count(*) FROM people.contact_points")]
    [InlineData("SELECT count(*) FROM people.consents")]
    [InlineData("SELECT count(*) FROM people.person_notes")]
    [InlineData("SELECT count(*) FROM scheduling.pass_products")]
    [InlineData("SELECT title FROM scheduling.closures")]
    [InlineData("SELECT count(*) FROM scheduling.closure_pass_extensions")]
    [InlineData("SELECT count(*) FROM notifications.session_messages")]
    [InlineData("SELECT answers_ciphertext FROM people.health_declarations")]
    [InlineData("SELECT has_yes FROM people.health_declarations")]
    public async Task Platform_IsRefusedWhatItsCodeDoesNotRead(string sql)
    {
        var database = await MigrateAsync();

        var read = async () =>
        {
            await using var connection = ConnectAsPlatform(database);
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand(sql, connection);
            await command.ExecuteScalarAsync();
        };

        (await read.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be(InsufficientPrivilege);
    }

    [Fact]
    public async Task Platform_StillRunsTheRetentionDeleteOfSupersededDeclarations()
    {
        var database = await MigrateAsync();

        await using var connection = ConnectAsPlatform(database);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(
            "DELETE FROM people.health_declarations WHERE superseded_at IS NOT NULL AND superseded_at <= now()", connection);
        (await command.ExecuteNonQueryAsync()).Should().Be(0);
    }

    private readonly (string Username, string Password) platform = ("tempo_platform", Guid.NewGuid().ToString("N"));

    private async Task<string> MigrateAsync()
    {
        var database = await postgres.CreateDatabaseAsync();
        var result = await MigrationRunner.RunAsync(
            new DatabaseEndpoint(postgres.Host, postgres.Port, database, SslMode.Disable),
            postgres.Master,
            ("tempo_app", Guid.NewGuid().ToString("N")),
            platform,
            ("tempo_migrator", Guid.NewGuid().ToString("N")),
            new NullUpgradeLog(),
            CancellationToken.None);
        result.Successful.Should().BeTrue();
        return database;
    }

    private NpgsqlConnection ConnectAsPlatform(string database) =>
        new(new NpgsqlConnectionStringBuilder
        {
            Host = postgres.Host,
            Port = postgres.Port,
            Database = database,
            Username = platform.Username,
            Password = platform.Password,
            SslMode = SslMode.Disable,
            Pooling = false
        }.ConnectionString);

    private static async Task<List<string>> ListAsync(NpgsqlConnection connection, string sql, params object[] parameters)
    {
        await using var command = new NpgsqlCommand(sql, connection);
        foreach (var value in parameters)
        {
            command.Parameters.Add(new NpgsqlParameter { Value = value });
        }

        var values = new List<string>();
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            values.Add(reader.GetString(0));
        }

        return values;
    }
}
