using Tempo.Platform.BuildingBlocks.Errors;
using Tempo.Platform.BuildingBlocks.Persistence;
using Tempo.Platform.BuildingBlocks.Tenancy;
using Tempo.Platform.Modules.Audit;

namespace Tempo.Platform.Modules.Identity.Application;

/// <summary>The terms version every login must accept (docs/43 section 2, N-1), from `TEMPO_TERMS_VERSION`.</summary>
public sealed record TermsVersion(string Current)
{
    /// <summary>The first draft wording in docs/legal, until the lawyer's version replaces it.</summary>
    public const string Default = "2026-12-draft-1";

    /// <summary>The configured version, or the default; one longer than the table allows fails at startup, not on accept.</summary>
    public static TermsVersion From(string? configured)
    {
        var version = string.IsNullOrWhiteSpace(configured) ? Default : configured.Trim();
        return version.Length <= 64
            ? new TermsVersion(version)
            : throw new InvalidOperationException("TEMPO_TERMS_VERSION is longer than 64 characters.");
    }
}

/// <summary>`TermsStatus`: the current version and when the caller accepted it, if they did.</summary>
public sealed record TermsState(string CurrentVersion, DateTimeOffset? AcceptedAt)
{
    public bool Accepted => AcceptedAt is not null;
}

/// <summary>One accepted version of a login, for the person export.</summary>
public sealed record TermsAcceptanceView(string Version, DateTimeOffset AcceptedAt);

/// <summary>docs/43 section 2: the caller's acceptance, and what staff see of a person's.</summary>
public interface ITermsService
{
    Task<TermsState> GetAsync(Guid accountId, CancellationToken cancellationToken);

    /// <summary>Accepts the exact current version; the same version twice is a no-op. Any other is 409.</summary>
    Task<TermsState> AcceptAsync(Guid accountId, string? version, string correlationId, CancellationToken cancellationToken);

    /// <summary>When the login linked to this person of the current studio accepted the current version.</summary>
    Task<DateTimeOffset?> AcceptedAtOfPersonAsync(TenantContext tenant, Guid personId, CancellationToken cancellationToken);

    /// <summary>Every version the login linked to this person accepted, oldest first (the person export).</summary>
    Task<IReadOnlyList<TermsAcceptanceView>> AcceptancesOfPersonAsync(TenantContext tenant, Guid personId, CancellationToken cancellationToken);
}

public sealed class TermsService(IDataSourceProvider dataSources, TermsVersion terms) : ITermsService
{
    public async Task<TermsState> GetAsync(Guid accountId, CancellationToken cancellationToken)
    {
        await using var unitOfWork = await UnitOfWork.BeginAsync(dataSources, DatabaseRole.Application, accountId, null, cancellationToken);
        var acceptedAt = await AcceptedAtAsync(unitOfWork, accountId, cancellationToken);
        await unitOfWork.CommitAsync(cancellationToken);
        return new TermsState(terms.Current, acceptedAt);
    }

    public async Task<TermsState> AcceptAsync(Guid accountId, string? version, string correlationId, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(version))
        {
            throw new DomainRuleViolationException(ViolationKind.Validation, "version.required", "Send the version you accept.", "version");
        }

        if (!string.Equals(version, terms.Current, StringComparison.Ordinal))
        {
            throw new DomainRuleViolationException(ViolationKind.Conflict, "terms.version_mismatch", "These are not the current terms. Reload and read them again.", "version");
        }

        await using var unitOfWork = await UnitOfWork.BeginAsync(dataSources, DatabaseRole.Application, accountId, null, cancellationToken);
        await using (var insert = unitOfWork.Command(
            """
            INSERT INTO identity.terms_acceptances (user_account_id, version, accepted_at)
            VALUES ($1, $2, now())
            ON CONFLICT (user_account_id, version) DO NOTHING
            """,
            accountId,
            terms.Current))
        {
            if (await insert.ExecuteNonQueryAsync(cancellationToken) == 1)
            {
                await AuditWriter.WriteAsync(
                    unitOfWork,
                    new AuditEvent(null, "user", accountId, "terms.accepted", "user_account", accountId, correlationId, new { version = terms.Current }),
                    cancellationToken);
            }
        }

        var acceptedAt = await AcceptedAtAsync(unitOfWork, accountId, cancellationToken);
        await unitOfWork.CommitAsync(cancellationToken);
        return new TermsState(terms.Current, acceptedAt);
    }

    public async Task<DateTimeOffset?> AcceptedAtOfPersonAsync(TenantContext tenant, Guid personId, CancellationToken cancellationToken)
    {
        var all = await AcceptancesOfPersonAsync(tenant, personId, cancellationToken);
        return all.FirstOrDefault(a => string.Equals(a.Version, terms.Current, StringComparison.Ordinal))?.AcceptedAt;
    }

    public async Task<IReadOnlyList<TermsAcceptanceView>> AcceptancesOfPersonAsync(TenantContext tenant, Guid personId, CancellationToken cancellationToken)
    {
        await using var unitOfWork = await UnitOfWork.BeginAsync(dataSources, DatabaseRole.Application, tenant.UserAccountId, tenant.OrganizationId, cancellationToken);
        var rows = new List<TermsAcceptanceView>();
        await using (var command = unitOfWork.Command("SELECT version, accepted_at FROM identity.terms_acceptances_of_person($1)", personId))
        await using (var reader = await command.ExecuteReaderAsync(cancellationToken))
        {
            while (await reader.ReadAsync(cancellationToken))
            {
                rows.Add(new TermsAcceptanceView(reader.GetString(0), await reader.GetFieldValueAsync<DateTimeOffset>(1, cancellationToken)));
            }
        }

        await unitOfWork.CommitAsync(cancellationToken);
        return rows;
    }

    private async Task<DateTimeOffset?> AcceptedAtAsync(UnitOfWork unitOfWork, Guid accountId, CancellationToken cancellationToken)
    {
        await using var command = unitOfWork.Command(
            "SELECT accepted_at FROM identity.terms_acceptances WHERE user_account_id = $1 AND version = $2",
            accountId,
            terms.Current);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        return await reader.GetFieldValueAsync<DateTimeOffset>(0, cancellationToken);
    }
}
