using System.Globalization;
using Microsoft.AspNetCore.Mvc;
using Tempo.Api.Tenancy;
using Tempo.Contracts.Api.Platform;
using Tempo.Platform.BuildingBlocks.Tenancy;
using Tempo.Platform.Modules.Audit;
using Tempo.Platform.Modules.PlatformAdmin;
using Tempo.Platform.Modules.PlatformAdmin.Export;

namespace Tempo.Api.Endpoints;

/// <summary>
/// The operator console (docs/26 section 8.4) and a studio's own audit log
/// (section 8.2).
/// </summary>
public static class PlatformEndpoints
{
    public static IEndpointRouteBuilder MapPlatformEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var platform = endpoints.MapPlatformGroup();
        platform.MapGet("/organizations", ListAsync).WithName("platformListOrganizations").Produces<PlatformOrganizationPageResponse>();
        platform.MapGet("/organizations/{organizationId:guid}", GetAsync).WithName("platformGetOrganization").Produces<PlatformOrganizationResponse>();
        platform.MapDelete("/organizations/{organizationId:guid}", DeleteAsync).WithName("platformDeleteOrganization").Produces(StatusCodes.Status204NoContent);
        platform.MapPost("/organizations/{organizationId:guid}/export", ExportAsync).WithName("platformExportOrganization").Produces(StatusCodes.Status200OK, contentType: "application/zip");
        platform.MapPost("/organizations/{organizationId:guid}/suspend", SuspendAsync).WithName("platformSuspendOrganization").Produces<PlatformOrganizationResponse>();
        platform.MapPost("/organizations/{organizationId:guid}/reactivate", ReactivateAsync).WithName("platformReactivateOrganization").Produces<PlatformOrganizationResponse>();
        platform.MapPost("/organizations/{organizationId:guid}/force-owner-transfer", ForceOwnerTransferAsync).WithName("platformForceOwnerTransfer").Produces<PlatformOrganizationResponse>();
        platform.MapGet("/stats", StatsAsync).WithName("platformGetStats").Produces<PlatformStatsResponse>();

        endpoints.MapTenantGroup().MapGet("/audit-events", ListAuditEventsAsync).RequirePermission(Permissions.AuditView).WithName("listAuditEvents").Produces<AuditEventPageResponse>();

        return endpoints;
    }

    private static async Task<IResult> ListAsync(HttpContext httpContext, string? status, Guid? before, int? limit, IPlatformService platform)
    {
        var page = await platform.ListAsync(OrganizationEndpoints.ParseEnum<OrganizationStatus>(status, "status"), before, limit ?? 50, httpContext.RequestAborted);
        return Results.Ok(new PlatformOrganizationPageResponse([.. page.Items.Select(ToResponse)], page.NextBefore));
    }

    private static async Task<IResult> GetAsync(HttpContext httpContext, Guid organizationId, IPlatformService platform) =>
        Results.Ok(ToResponse(await platform.GetAsync(OperatorRouteFilter.Current(httpContext), organizationId, httpContext.RequestAborted)));

    /// <summary>
    /// A-3: a recent sign-in, the name typed, and a studio suspended for at least the configured days: 0 on dev and
    /// 30 anywhere else, unless `TEMPO_STUDIO_REMOVAL_MIN_DAYS` says otherwise.
    /// </summary>
    private static async Task<IResult> DeleteAsync(
        HttpContext httpContext,
        Guid organizationId,
        [FromBody] DeleteOrganizationRequest request,
        IPlatformService platform,
        IConfiguration configuration,
        TimeProvider clock)
    {
        StepUp.Require(httpContext, clock);
        await platform.DeleteOrganizationAsync(OperatorRouteFilter.Current(httpContext), organizationId, request.ConfirmName, StudioRemovalMinDays(configuration), httpContext.RequestAborted);
        return Results.NoContent();
    }

    /// <summary>
    /// The whole-studio export (docs/41, docs/43 section 4, N-6): a recent sign-in as for studio removal, then the zip
    /// in the response, never stored. The row counts ride along for the operator's script; the content never leaves
    /// except in the body.
    /// </summary>
    private static async Task<IResult> ExportAsync(HttpContext httpContext, Guid organizationId, IStudioExportService exports, TimeProvider clock)
    {
        StepUp.Require(httpContext, clock);
        var export = await exports.ExportAsync(OperatorRouteFilter.Current(httpContext), organizationId, httpContext.RequestAborted);
        httpContext.Response.Headers.ContentDisposition = $"attachment; filename=\"{export.FileName}\"";
        httpContext.Response.Headers.CacheControl = "no-store";
        httpContext.Response.Headers["X-Tempo-Export-Counts"] = string.Join(';', export.Counts.Select(c => $"{c.Key}={c.Value.ToString(CultureInfo.InvariantCulture)}"));
        return Results.Bytes(export.Zip, "application/zip");
    }

    public static int StudioRemovalMinDays(IConfiguration configuration)
    {
        if (int.TryParse(configuration["TEMPO_STUDIO_REMOVAL_MIN_DAYS"], NumberStyles.Integer, CultureInfo.InvariantCulture, out var days) && days >= 0)
        {
            return days;
        }

        return string.Equals(configuration["TEMPO_ENVIRONMENT"], "dev", StringComparison.Ordinal) ? 0 : 30;
    }

    private static Task<IResult> SuspendAsync(HttpContext httpContext, Guid organizationId, ReasonRequest request, IPlatformService platform) =>
        SetStatusAsync(httpContext, organizationId, OrganizationStatus.Suspended, request, platform);

    private static Task<IResult> ReactivateAsync(HttpContext httpContext, Guid organizationId, ReasonRequest request, IPlatformService platform) =>
        SetStatusAsync(httpContext, organizationId, OrganizationStatus.Active, request, platform);

    private static async Task<IResult> SetStatusAsync(HttpContext httpContext, Guid organizationId, OrganizationStatus status, ReasonRequest request, IPlatformService platform)
    {
        var updated = await platform.SetStatusAsync(OperatorRouteFilter.Current(httpContext), organizationId, status, request.Reason ?? string.Empty, httpContext.RequestAborted);
        return Results.Ok(ToResponse(updated));
    }

    private static async Task<IResult> ForceOwnerTransferAsync(HttpContext httpContext, Guid organizationId, ForceOwnerTransferRequest request, IPlatformService platform, TimeProvider clock)
    {
        // The only way to change an owner without the owner: an owner transfer, so a recent sign-in (docs/27 section 3.6, #541).
        StepUp.Require(httpContext, clock);
        var updated = await platform.ForceOwnerTransferAsync(
            OperatorRouteFilter.Current(httpContext),
            organizationId,
            request.ToMembershipId,
            request.Reason ?? string.Empty,
            request.Ticket ?? string.Empty,
            httpContext.RequestAborted);
        return Results.Ok(ToResponse(updated));
    }

    private static async Task<IResult> StatsAsync(HttpContext httpContext, IPlatformService platform)
    {
        var s = await platform.StatsAsync(httpContext.RequestAborted);
        return Results.Ok(new PlatformStatsResponse(s.ActiveOrganizations, s.SuspendedOrganizations, s.Accounts, s.ActiveMemberships, s.HourlyBackupThreshold));
    }

    private static async Task<IResult> ListAuditEventsAsync(HttpContext httpContext, Guid? before, int? limit, IAuditService audit)
    {
        var page = await audit.ListAsync(TenantRouteFilter.Current(httpContext), before, limit ?? 50, httpContext.RequestAborted);
        return Results.Ok(new AuditEventPageResponse(
            [.. page.Items.Select(e => new AuditEventResponse(e.Id, e.OccurredAt, e.ActorType, e.ActorDisplayName, e.Action, e.TargetType, e.TargetId, e.Data))],
            page.NextBefore));
    }

    private static PlatformOrganizationResponse ToResponse(PlatformOrganizationView o) =>
        new(
            o.Id,
            o.Slug,
            o.DisplayName,
            StoredValue.Of(o.Status),
            o.CreatedAt,
            new PlatformOwnerResponse(o.OwnerAccountId, o.OwnerEmail, o.OwnerDisplayName),
            new MemberCountsResponse(o.MemberCounts.Owner, o.MemberCounts.Admin, o.MemberCounts.Staff, o.MemberCounts.Client));
}
