using System.Text.Json;
using Tempo.Contracts.Api.Authorization;

namespace Tempo.Contracts.Api.Organizations;

/// <summary>`Organization` in contracts/openapi/tempo-api.v1.yaml. Send `Version` back in If-Match.</summary>
public sealed record OrganizationResponse(
    Guid Id,
    string Slug,
    string DisplayName,
    string Status,
    string CountryCode,
    string DefaultLocale,
    string TimeZone,
    string CurrencyCode,
    bool JoinLinkEnabled,
    StudioContactBody Contact,
    DateTimeOffset CreatedAt,
    string Version);

public sealed record CreateOrganizationRequest(string? DisplayName, string? Slug, string? TimeZone, string? DefaultLocale);

/// <summary>
/// `UpdateOrganizationRequest`. `Contact`, when sent, replaces the whole contact: every key must be there (null clears a
/// field). It stays raw JSON so the API can tell a missing key from a null one; `null` leaves the contact alone.
/// </summary>
public sealed record UpdateOrganizationRequest(string? DisplayName, string? TimeZone, string? DefaultLocale, JsonElement? Contact = null);

/// <summary>`StudioContact` (docs/43 section 3): every field is sent, null while unset. Phones in E.164.</summary>
public sealed record StudioContactBody(string? Phone, string? Whatsapp, string? Email, string? Address);

/// <summary>`Member`: a membership with the person's name and email, its roles and its person record.</summary>
public sealed record MemberResponse(
    Guid Id,
    Guid UserAccountId,
    string Email,
    string? DisplayName,
    string Role,
    IReadOnlyList<RoleSummaryResponse> Roles,
    Guid? PersonId,
    string Status,
    DateTimeOffset JoinedAt,
    string Version);

public sealed record MemberPageResponse(IReadOnlyList<MemberResponse> Items, Guid? NextBefore);

/// <summary>`UpdateMemberRequest`: role is admin, staff or client; status is active or suspended.</summary>
public sealed record UpdateMemberRequest(string? Role, string? Status);

/// <summary>
/// `Brand` (docs/35 section 2): the studio's app name, accent, icon background, logo and icon. `Customized` is false
/// while the defaults stand. Send `Version` back in If-Match.
/// </summary>
public sealed record BrandResponse(
    string AppName,
    string AccentId,
    string IconBackground,
    Uri? LogoUrl,
    Uri? LogoSmallUrl,
    Uri? IconUrl,
    bool Customized,
    string Version);

/// <summary>`BrandInput`: every field, as the console's brand settings save them.</summary>
public sealed record UpdateBrandRequest(string? AppName, string? AccentId, string? IconBackground);
