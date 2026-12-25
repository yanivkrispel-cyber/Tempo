using FluentAssertions;
using Npgsql;
using Tempo.DatabaseMigrator;
using Tempo.Platform.BuildingBlocks.Persistence;
using Tempo.Platform.Modules.Identity.Application;
using Tempo.Platform.Modules.PlatformAdmin;
using Xunit;

namespace Tempo.IntegrationTests.DatabaseMigrator;

/// <summary>
/// The rehearsal of `docs/runbooks/restore.md`, "A new Cognito pool": the runbook's own SQL, read from the file and run
/// as Neon's project owner is (not a superuser), and then sign-ins through the code that a real one takes.
/// </summary>
public sealed class NewCognitoPoolRunbookTests(PostgresFixture postgres) : IClassFixture<PostgresFixture>
{
    private const string OldPool = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_Old";
    private const string NewPool = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_New";
    private const string OldOperators = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_OldOperators";
    private const string NewOperators = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_NewOperators";

    [Fact]
    public async Task TheRunbook_LinksEveryoneToTheirOldAccount_AndListsWhoItLeftOut()
    {
        await using var studio = await Database.CreateAsync(postgres);
        var dana = await studio.SignInAsync(OldPool, "old-dana", "dana@example.com");
        var noga = await studio.SignInAsync(OldPool, "old-noga", "Noga@Example.com");
        await studio.SignInAsync(OldPool, "old-twin-1", "twin@example.com");
        await studio.SignInAsync(OldPool, "old-twin-2", "twin@example.com");
        await studio.SignInAsync(OldPool, "old-unproven", "unproven@example.com", verified: false);
        await studio.SignInAsync(OldPool, "old-forgotten", "forgotten@example.com");
        foreach (var name in new[] { "operator", "absent" })
        {
            await studio.AsSuperuserAsync($"INSERT INTO platform_admin.operators (id, email, issuer, subject, status, created_at, updated_at) VALUES (gen_random_uuid(), '{name}@example.com', '{OldOperators}', 'old-{name}', 'active', now(), now())");
        }

        var (left, operators) = await studio.LinkAsync(
            [("dana@example.com", "new-dana"), ("noga@example.com", "new-noga"), ("twin@example.com", "new-twin"), ("unproven@example.com", "new-unproven"), ("never-came@example.com", "new-never")],
            [("operator@example.com", "new-operator")]);

        (await studio.SignInAsync(NewPool, "new-dana", "dana@example.com")).Should().Be(dana, "the first sign-in must find the old account");
        (await studio.SignInAsync(NewPool, "new-noga", "noga@example.com")).Should().Be(noga, "Cognito keeps addresses in lower case");
        (await studio.Accounts.FindAsync(OldPool, "old-dana", CancellationToken.None)).Should().BeNull();
        (await studio.Accounts.FindAsync(NewPool, "new-twin", CancellationToken.None)).Should().BeNull("two accounts have this address");
        (await studio.Accounts.FindAsync(NewPool, "new-unproven", CancellationToken.None)).Should().BeNull("nobody proved that this address is theirs");
        (await new PlatformService(studio, TimeProvider.System).FindActiveAsync(NewOperators, "new-operator", CancellationToken.None)).Should().NotBeNull();
        operators.Should().Equal("absent@example.com");
        left.Should().BeEquivalentTo(new[]
        {
            new LeftOut("forgotten@example.com", 1, true, 1),
            new LeftOut("never-came@example.com", 0, null, 0),
            new LeftOut("twin@example.com", 2, true, 2),
            new LeftOut("unproven@example.com", 1, false, 1)
        });
    }

    [Fact]
    public async Task ASignInBeforeTheLink_IsListed_AndLinksAfterItsEmptyAccountIsRemoved()
    {
        await using var studio = await Database.CreateAsync(postgres);
        var dana = await studio.SignInAsync(OldPool, "old-dana", "dana@example.com");
        var early = await studio.SignInAsync(NewPool, "new-dana", "dana@example.com");
        early.Should().NotBe(dana, "this is what the runbook warns of");

        (await studio.LinkAsync([("dana@example.com", "new-dana")], [])).People.Should().Equal(new LeftOut("dana@example.com", 2, true, 1));
        (await studio.RunAsync(Runbook("duplicates")))[0].Select(row => (row[0], row[1], row[3])).Should().Equal(
            ("dana@example.com", dana, OldPool), ("dana@example.com", early, NewPool));

        await studio.RemoveDuplicateAsync(early);
        (await studio.LinkAsync([("dana@example.com", "new-dana")], [])).People.Should().BeEmpty();
        (await studio.SignInAsync(NewPool, "new-dana", "dana@example.com")).Should().Be(dana);
    }

    [Fact]
    public async Task RemovingTheDuplicate_WithTheWrongId_TakesNothing()
    {
        await using var studio = await Database.CreateAsync(postgres);
        var dana = await studio.SignInAsync(OldPool, "old-dana", "dana@example.com");
        await studio.SignInAsync(NewPool, "new-dana", "dana@example.com");
        var noga = await studio.SignInAsync(NewPool, "new-noga", "noga@example.com");

        await studio.RemoveDuplicateAsync(dana);
        await studio.RemoveDuplicateAsync(noga);

        (await studio.Accounts.FindAsync(OldPool, "old-dana", CancellationToken.None)).Should().NotBeNull("it is the real account");
        (await studio.Accounts.FindAsync(NewPool, "new-noga", CancellationToken.None)).Should().NotBeNull("nobody else has this address, so it is no duplicate");
    }

    [Fact]
    public async Task RemovingTheDuplicate_NeverTakesAnAccountThatBelongsToAStudio()
    {
        await using var studio = await Database.CreateAsync(postgres);
        await studio.SignInAsync(OldPool, "old-owner", "owner@example.com");
        var owner = await studio.SignInAsync(NewPool, "new-owner", "owner@example.com");
        await new Platform.Modules.Organizations.Application.OrganizationService(studio).CreateAsync(
            new Platform.BuildingBlocks.Tenancy.AccountSnapshot(owner, Platform.BuildingBlocks.Tenancy.AccountStatus.Active, true),
            new Platform.Modules.Organizations.Application.NewOrganization("Main", "studio-main", null, null), "c", CancellationToken.None);

        await studio.RemoveDuplicateAsync(owner);

        (await studio.Accounts.FindAsync(NewPool, "new-owner", CancellationToken.None)).Should().NotBeNull();
    }

    /// <summary>The SQL block of the runbook's section that starts with `-- <paramref name="name"/>:`.</summary>
    private static string Runbook(string name)
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "Tempo.sln")))
        {
            directory = directory.Parent;
        }

        var text = File.ReadAllText(Path.Combine(directory!.FullName, "docs", "runbooks", "restore.md")).ReplaceLineEndings("\n");
        var block = text.Split("```sql\n").Skip(1).Select(part => part.Split("```")[0]).SingleOrDefault(part => part.TrimStart().StartsWith($"-- {name}:", StringComparison.Ordinal));
        return block ?? throw new InvalidOperationException($"restore.md has no SQL block that starts with `-- {name}:`.");
    }

    private sealed record LeftOut(string Email, long Accounts, bool? Verified, long StillOld);

    /// <summary>A migrated database whose master is not a superuser, like Neon's `neondb_owner`.</summary>
    private sealed class Database : IDataSourceProvider, ICognitoUserReader, IAsyncDisposable
    {
        private readonly PostgresFixture postgres;
        private readonly string name;
        private readonly string suffix;
        private readonly Dictionary<DatabaseRole, NpgsqlDataSource> runtime;
        private readonly NpgsqlDataSource owner;
        private readonly Dictionary<string, CognitoUser> users = [];

        private Database(PostgresFixture postgres, string name, string suffix, NpgsqlDataSource owner, Dictionary<DatabaseRole, NpgsqlDataSource> runtime)
        {
            (this.postgres, this.name, this.suffix, this.owner, this.runtime) = (postgres, name, suffix, owner, runtime);
            Accounts = new AccountService(this, this);
        }

        public AccountService Accounts { get; }

        public static async Task<Database> CreateAsync(PostgresFixture postgres)
        {
            var (name, master) = await postgres.CreateManagedMasterDatabaseAsync();
            var suffix = master.Username["tempo_master_".Length..];
            (string, string) Role(string role) => ($"{role}_{suffix}", Guid.NewGuid().ToString("N"));
            var (app, platform) = (Role("tempo_app"), Role("tempo_platform"));
            await MigrationRunner.RunAsync(
                new DatabaseEndpoint(postgres.Host, postgres.Port, name, SslMode.Disable), master, app, platform, Role("tempo_migrator"), new NullUpgradeLog(), CancellationToken.None);
            NpgsqlDataSource Source((string Username, string Password) role) => NpgsqlDataSource.Create(new NpgsqlConnectionStringBuilder
            {
                Host = postgres.Host,
                Port = postgres.Port,
                Database = name,
                Username = role.Username,
                Password = role.Password,
                SslMode = SslMode.Disable,
                MaxPoolSize = 3
            }.ConnectionString);
            return new Database(postgres, name, suffix, Source(master), new() { [DatabaseRole.Application] = Source(app), [DatabaseRole.Platform] = Source(platform) });
        }

        public async Task<Guid> SignInAsync(string pool, string subject, string email, bool verified = true)
        {
            users[subject] = new CognitoUser(email, verified);
            return (await Accounts.StartSessionAsync(new SignIn(pool, subject, subject, DateTimeOffset.UtcNow, "test"), CancellationToken.None)).Id;
        }

        /// <summary>Step 5 as written, with the rows where the two `\copy` lines stand, up to and with the COMMIT.</summary>
        public async Task<(List<LeftOut> People, List<string> Operators)> LinkAsync((string Email, string Subject)[] customers, (string Email, string Subject)[] operators)
        {
            static string Rows(string table, (string Email, string Subject)[] rows) =>
                rows.Length == 0 ? string.Empty : $"INSERT INTO {table} VALUES {string.Join(", ", rows.Select(r => $"('{r.Email}', '{r.Subject}')"))};\n";
            var sql = Runbook("link");
            foreach (var line in sql.Split('\n').Where(line => line.TrimStart().StartsWith("\\copy ", StringComparison.Ordinal)))
            {
                var rows = line.Contains("new_operator_subjects", StringComparison.Ordinal) ? Rows("new_operator_subjects", operators) : Rows("new_subjects", customers);
                sql = sql.Replace(line, rows, StringComparison.Ordinal);
            }

            var results = await RunAsync($"{sql}\nCOMMIT;");
            results.Should().HaveCount(2, "the block lists the people and the operators who did not link");
            return (
                [.. results[0].Select(row => new LeftOut((string)row[0]!, (long)row[1]!, (bool?)row[2], (long)row[3]!))],
                [.. results[1].Select(row => (string)row[0]!)]);
        }

        public async Task RemoveDuplicateAsync(Guid id) => await RunAsync(Runbook("remove-duplicate").Replace(":'duplicate_id'", $"'{id}'", StringComparison.Ordinal));

        /// <summary>Runs as the project owner and returns the rows of each query in it.</summary>
        public async Task<List<List<object?[]>>> RunAsync(string sql)
        {
            var results = new List<List<object?[]>>();
            await using var command = owner.CreateCommand(sql
                .Replace("tempo_migrator", $"tempo_migrator_{suffix}", StringComparison.Ordinal)
                .Replace(":'old_issuer'", $"'{OldPool}'", StringComparison.Ordinal)
                .Replace(":'new_issuer'", $"'{NewPool}'", StringComparison.Ordinal)
                .Replace(":'old_operator_issuer'", $"'{OldOperators}'", StringComparison.Ordinal)
                .Replace(":'new_operator_issuer'", $"'{NewOperators}'", StringComparison.Ordinal));
            await using var reader = await command.ExecuteReaderAsync();
            do
            {
                if (reader.FieldCount == 0)
                {
                    continue;
                }

                var rows = new List<object?[]>();
                while (await reader.ReadAsync())
                {
                    rows.Add([.. Enumerable.Range(0, reader.FieldCount).Select(i => reader.IsDBNull(i) ? null : reader.GetValue(i))]);
                }

                results.Add(rows);
            }
            while (await reader.NextResultAsync());

            return results;
        }

        public async Task AsSuperuserAsync(string sql)
        {
            await using var connection = postgres.ConnectAsMaster(name);
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand(sql, connection);
            await command.ExecuteNonQueryAsync();
        }

        public ValueTask<NpgsqlDataSource> GetAsync(DatabaseRole role, CancellationToken cancellationToken) => ValueTask.FromResult(runtime[role]);

        public Task<CognitoUser> GetAsync(string issuer, string username, CancellationToken cancellationToken) => Task.FromResult(users[username]);

        public async ValueTask DisposeAsync()
        {
            await owner.DisposeAsync();
            foreach (var source in runtime.Values)
            {
                await source.DisposeAsync();
            }
        }
    }
}
