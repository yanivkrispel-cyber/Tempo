using Tempo.Contracts.Api.Notifications;

namespace Tempo.Contracts.Api.Scheduling;

/// <summary>`ClosureDates` in contracts/openapi/tempo-api.v1.yaml (docs/44).</summary>
public sealed record ClosureDatesRequest(DateOnly? StartsOn, DateOnly? EndsOn);

/// <summary>`CreateClosureRequest`.</summary>
public sealed record CreateClosureRequest(DateOnly? StartsOn, DateOnly? EndsOn, string? Title, bool? ExtendPasses, AnnouncementInput? Announcement);

/// <summary>`UndoClosureRequest`.</summary>
public sealed record UndoClosureRequest(AnnouncementInput? Announcement);

/// <summary>`ClosureSummary`.</summary>
public sealed record ClosureSummaryResponse(int Sessions, int Booked, int Waitlisted, int PassesExtended, bool ExtendPasses, bool CanUndo, DateTimeOffset CreatedAt);

/// <summary>`Closure`.</summary>
public sealed record ClosureResponse(Guid Id, DateOnly StartsOn, DateOnly EndsOn, string Title, ClosureSummaryResponse? Summary);

/// <summary>`ClosureList`.</summary>
public sealed record ClosureListResponse(IReadOnlyList<ClosureResponse> Items);

/// <summary>`ClosurePreviewSession`.</summary>
public sealed record ClosurePreviewSessionResponse(Guid SessionId, DateTimeOffset StartsAt, DateOnly LocalDate, string ClassTypeName, string? InstructorName, int Booked, int Waitlisted);

public sealed record ClosurePreviewTotalsResponse(int Sessions, int Booked, int Waitlisted, int People, int WithoutLogin, int Passes);

/// <summary>`ClosurePreview`.</summary>
public sealed record ClosurePreviewResponse(IReadOnlyList<ClosurePreviewSessionResponse> Sessions, ClosurePreviewTotalsResponse Totals, DateOnly ScheduledThrough, int Recipients, int MaxRecipients);

/// <summary>`ClosureUndone`.</summary>
public sealed record ClosureUndoneResponse(int SessionsReopened, int PassesShortened, int PassesKept);
