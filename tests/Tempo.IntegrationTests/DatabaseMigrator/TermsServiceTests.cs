using FluentAssertions;
using Tempo.Platform.BuildingBlocks.Errors;
using Tempo.Platform.BuildingBlocks.Persistence;
using Tempo.Platform.BuildingBlocks.Tenancy;
using Tempo.Platform.Modules.Identity.Application;
using Tempo.Platform.Modules.Organizations.Application;
using Tempo.Platform.Modules.Organizations.Infrastructure;
using Xunit;

namespace Tempo.IntegrationTests.DatabaseMigrator;

/// <summary>
/// Terms acceptance (docs/43 section 2, migration 0045) against PostgreSQL 18 as `tempo_app`: the exact current
/// version once per account, row-level security on the caller's own rows, staff reading a person of their own studio
/// only, and the rows going with a deleted account.
/// </summary>
public sealed class TermsServiceTests(PostgresFixture postgres) : IClassFixture<PostgresFixture>
{
    private static readonly TermsVersion Current = new("2026-12-draft-1");

    [Fact]
    public async Task ANewAccount_HasNotAcceptedTheCurrentVersion()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var account = await AccountAsync(db, "noa");

        var state = await new TermsService(db, Current).GetAsync(account, CancellationToken.None);

        state.CurrentVersion.Should().Be("2026-12-draft-1");
        state.Accepted.Should().BeFalse();
        state.AcceptedAt.Should().BeNull();
    }

    [Fact]
    public async Task Accept_RecordsTheVersionOnce_AndAuditsOnce()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var account = await AccountAsync(db, "noa");
        var terms = new TermsService(db, Current);

        var first = await terms.AcceptAsync(account, "2026-12-draft-1", "c1", CancellationToken.None);
        var again = await terms.AcceptAsync(account, "2026-12-draft-1", "c2", CancellationToken.None);

        first.Accepted.Should().BeTrue();
        again.AcceptedAt.Should().Be(first.AcceptedAt, "the same version twice is a no-op");
        (await db.AsMasterAsync("SELECT count(*) FROM identity.terms_acceptances WHERE user_account_id = $1", account)).Should().Be(1L);
        (await db.AsMasterAsync("SELECT count(*) FROM audit.audit_events WHERE action = 'terms.accepted' AND actor_id = $1", account)).Should().Be(1L);
        (await new TermsService(db, Current).GetAsync(account, CancellationToken.None)).Accepted.Should().BeTrue();
    }

    [Fact]
    public async Task Accept_AnotherVersion_IsAConflict_AndNothingIsStored()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var account = await AccountAsync(db, "noa");
        var terms = new TermsService(db, Current);

        var old = () => terms.AcceptAsync(account, "2025-01-old", "c", CancellationToken.None);
        var empty = () => terms.AcceptAsync(account, " ", "c", CancellationToken.None);

        (await old.Should().ThrowAsync<DomainRuleViolationException>()).Which.Code.Should().Be("terms.version_mismatch");
        (await empty.Should().ThrowAsync<DomainRuleViolationException>()).Which.Code.Should().Be("version.required");
        (await db.AsMasterAsync("SELECT count(*) FROM identity.terms_acceptances")).Should().Be(0L);
    }

    [Fact]
    public async Task ANewVersion_AsksAgain()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var account = await AccountAsync(db, "noa");
        await new TermsService(db, Current).AcceptAsync(account, "2026-12-draft-1", "c", CancellationToken.None);

        var next = await new TermsService(db, new TermsVersion("2027-01-final")).GetAsync(account, CancellationToken.None);

        next.Accepted.Should().BeFalse();
    }

    [Fact]
    public async Task TheAppRole_SeesAndWritesOnlyItsOwnRows()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var noa = await AccountAsync(db, "noa");
        var dana = await AccountAsync(db, "dana");
        await new TermsService(db, Current).AcceptAsync(noa, "2026-12-draft-1", "c", CancellationToken.None);

        (await new TermsService(db, Current).GetAsync(dana, CancellationToken.None)).Accepted.Should().BeFalse();

        await using var connection = await (await db.GetAsync(DatabaseRole.Application, CancellationToken.None)).OpenConnectionAsync();
        await using var tx = await connection.BeginTransactionAsync();
        await using (var set = new Npgsql.NpgsqlCommand($"SELECT set_config('app.user_account_id', '{dana}', true)", connection, tx))
        {
            await set.ExecuteScalarAsync();
        }

        await using (var read = new Npgsql.NpgsqlCommand("SELECT count(*) FROM identity.terms_acceptances", connection, tx))
        {
            (await read.ExecuteScalarAsync()).Should().Be(0L, "row-level security hides another account's acceptance");
        }

        await using var forge = new Npgsql.NpgsqlCommand(
            $"INSERT INTO identity.terms_acceptances (user_account_id, version, accepted_at) VALUES ('{noa}', 'forged', now())", connection, tx);
        var insert = () => forge.ExecuteNonQueryAsync();
        await insert.Should().ThrowAsync<Npgsql.PostgresException>("nobody accepts for another account");
    }

    [Fact]
    public async Task Staff_SeeTheAcceptanceOfAPersonOfTheirStudio_AndNothingAcrossStudios()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var studioA = await StudioAsync(db, "studio-a");
        var studioB = await StudioAsync(db, "studio-b");
        var personA = await PersonOfAsync(db, studioA);
        var personB = await PersonOfAsync(db, studioB);
        await new TermsService(db, Current).AcceptAsync(studioA.UserAccountId, "2026-12-draft-1", "c", CancellationToken.None);
        await new TermsService(db, Current).AcceptAsync(studioB.UserAccountId, "2026-12-draft-1", "c", CancellationToken.None);
        var terms = new TermsService(db, Current);

        (await terms.AcceptedAtOfPersonAsync(studioA, personA, CancellationToken.None)).Should().NotBeNull();
        (await terms.AcceptancesOfPersonAsync(studioA, personA, CancellationToken.None)).Should().ContainSingle()
            .Which.Version.Should().Be("2026-12-draft-1");
        (await terms.AcceptedAtOfPersonAsync(studioA, personB, CancellationToken.None)).Should().BeNull("studio B's person is not studio A's to read");
        (await terms.AcceptancesOfPersonAsync(studioA, personB, CancellationToken.None)).Should().BeEmpty();
    }

    [Fact]
    public async Task DeletingTheAccount_RemovesItsAcceptances()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        var account = await AccountAsync(db, "noa");
        await new TermsService(db, Current).AcceptAsync(account, "2026-12-draft-1", "c", CancellationToken.None);

        await db.AsMasterAsync("DELETE FROM identity.user_accounts WHERE id = $1", account);

        (await db.AsMasterAsync("SELECT count(*) FROM identity.terms_acceptances")).Should().Be(0L);
    }

    private static async Task<Guid> AccountAsync(MigratedDatabase db, string name)
    {
        var id = Guid.CreateVersion7();
        await db.AsMasterAsync(
            "INSERT INTO identity.user_accounts (id, status, email, email_verified, identity_synced_at, created_at, updated_at) VALUES ($1, 'active', $2, true, now(), now(), now())",
            id,
            $"{name}-{id:N}@example.com");
        return id;
    }

    private static async Task<TenantContext> StudioAsync(MigratedDatabase db, string slug)
    {
        var id = await AccountAsync(db, $"owner-{slug}");
        var account = new AccountSnapshot(id, AccountStatus.Active, true);
        var studio = await new OrganizationService(db).CreateAsync(account, new NewOrganization("Main", slug, null, null), "c", CancellationToken.None);
        var membership = (await new MembershipDirectory(db).FindAsync(id, studio.Id, CancellationToken.None))!;
        return new TenantContext(studio.Id, id, membership.MembershipId, MembershipRole.Owner, OrganizationStatus.Active, "test");
    }

    /// <summary>The person record of the studio's owner, linked to the owner's login (created with the studio).</summary>
    private static async Task<Guid> PersonOfAsync(MigratedDatabase db, TenantContext studio)
    {
        var existing = await db.AsMasterAsync(
            "SELECT id FROM people.people WHERE organization_id = $1 AND user_account_id = $2",
            studio.OrganizationId,
            studio.UserAccountId);
        if (existing is Guid id)
        {
            return id;
        }

        var personId = Guid.CreateVersion7();
        await db.AsMasterAsync(
            "INSERT INTO people.people (organization_id, id, display_name, status, user_account_id, membership_id, source, created_at, updated_at) VALUES ($1, $2, 'Owner', 'active', $3, $4, 'organization_created', now(), now())",
            studio.OrganizationId,
            personId,
            studio.UserAccountId,
            studio.MembershipId);
        return personId;
    }
}
