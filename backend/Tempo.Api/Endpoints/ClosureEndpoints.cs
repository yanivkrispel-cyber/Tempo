using Tempo.Api.Tenancy;
using Tempo.Contracts.Api.Notifications;
using Tempo.Contracts.Api.Scheduling;
using Tempo.Platform.BuildingBlocks.Tenancy;
using Tempo.Platform.Modules.Scheduling.Application;

namespace Tempo.Api.Endpoints;

/// <summary>Closing the studio for a holiday or a break, and taking it back (docs/44 section 7).</summary>
public static class ClosureEndpoints
{
    public static IEndpointRouteBuilder MapClosureEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var tenant = endpoints.MapTenantGroup();

        tenant.MapGet("/closures", ListAsync).RequirePermission(Permissions.ScheduleView).WithName("listClosures").Produces<ClosureListResponse>();
        tenant.MapPost("/closures", CreateAsync).RequirePermission(Permissions.ScheduleManage).WithName("createClosure").Produces<ClosureResponse>(StatusCodes.Status201Created);
        // It writes nothing, so a restricted studio may ask.
        tenant.MapPost("/closures/preview", PreviewAsync).RequirePermission(Permissions.ScheduleManage).WithName("previewClosure").WithMetadata(new AllowWhenSubscriptionRestrictedAttribute()).Produces<ClosurePreviewResponse>();
        tenant.MapPost("/closures/{closureId:guid}/undo", UndoAsync).RequirePermission(Permissions.ScheduleManage).WithName("undoClosure").Produces<ClosureUndoneResponse>();

        return endpoints;
    }

    private static async Task<IResult> ListAsync(HttpContext httpContext, DateOnly? from, DateOnly? to, IClosureService closures) =>
        Results.Ok(new ClosureListResponse([.. (await closures.ListAsync(TenantRouteFilter.Current(httpContext), from, to, httpContext.RequestAborted)).Select(ToResponse)]));

    private static async Task<IResult> CreateAsync(HttpContext httpContext, CreateClosureRequest request, IClosureService closures)
    {
        var closure = new NewClosure(request.StartsOn, request.EndsOn, request.Title, request.ExtendPasses ?? false, Message(request.Announcement));
        return Results.Created((string?)null, ToResponse(await closures.CreateAsync(TenantRouteFilter.Current(httpContext), closure, httpContext.RequestAborted)));
    }

    private static async Task<IResult> PreviewAsync(HttpContext httpContext, ClosureDatesRequest request, IClosureService closures)
    {
        var preview = await closures.PreviewAsync(TenantRouteFilter.Current(httpContext), request.StartsOn, request.EndsOn, httpContext.RequestAborted);
        var totals = preview.Totals;
        return Results.Ok(new ClosurePreviewResponse(
            [.. preview.Sessions.Select(s => new ClosurePreviewSessionResponse(s.SessionId, s.StartsAt, s.LocalDate, s.ClassTypeName, s.InstructorName, s.Booked, s.Waitlisted))],
            new ClosurePreviewTotalsResponse(totals.Sessions, totals.Booked, totals.Waitlisted, totals.People, totals.WithoutLogin, totals.Passes),
            preview.ScheduledThrough,
            preview.Recipients,
            preview.MaxRecipients));
    }

    private static async Task<IResult> UndoAsync(HttpContext httpContext, Guid closureId, UndoClosureRequest? request, IClosureService closures)
    {
        var undone = await closures.UndoAsync(TenantRouteFilter.Current(httpContext), closureId, Message(request?.Announcement), httpContext.RequestAborted);
        return Results.Ok(new ClosureUndoneResponse(undone.SessionsReopened, undone.PassesShortened, undone.PassesKept));
    }

    private static ClosureMessage? Message(AnnouncementInput? input) => input is null ? null : new ClosureMessage(input.Subject, input.Body);

    private static ClosureResponse ToResponse(ClosureView c) => new(
        c.Id,
        c.StartsOn,
        c.EndsOn,
        c.Title,
        c.Summary is { } s ? new ClosureSummaryResponse(s.Sessions, s.Booked, s.Waitlisted, s.PassesExtended, s.ExtendPasses, s.CanUndo, s.CreatedAt) : null);
}
