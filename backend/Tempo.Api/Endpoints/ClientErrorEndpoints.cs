using System.Text.Json;
using System.Text.RegularExpressions;
using Npgsql;
using Tempo.Api.Tenancy;
using Tempo.Platform.BuildingBlocks.Diagnostics;
using Tempo.Platform.BuildingBlocks.Errors;
using Tempo.Platform.BuildingBlocks.RateLimits;

namespace Tempo.Api.Endpoints;

/// <summary>
/// An app reports an error its user met (board #746, K3): one log line and 202. It works before a sign-in, so it takes
/// no account; the line carries no person, studio or address. The report script is tools/scripts/client-errors-report.mjs.
/// </summary>
public static partial class ClientErrorEndpoints
{
    public const int MaxBodyBytes = 8 * 1024;

    /// <summary>How long the counter may take. The report counts for more than its limit when the database is away.</summary>
    private static readonly TimeSpan CounterTimeout = TimeSpan.FromSeconds(3);

    public static IEndpointRouteBuilder MapClientErrorEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapPost("/api/v1/client-errors", ReportAsync)
            .AllowAnonymous()
            .WithName("reportClientError")
            .Produces(StatusCodes.Status202Accepted);
        return endpoints;
    }

    private static async Task<IResult> ReportAsync(HttpContext httpContext, IClientRateLimiter limiter, ClientRateLimits limits, Serilog.ILogger log)
    {
        // Before the body is read, so that bad reports use up the address's hour too.
        await CountAsync(httpContext, limiter, limits, log);
        var report = Report.Parse(await ReadBodyAsync(httpContext.Request, httpContext.RequestAborted));

        log.ForContext("Version", report.Version)
            .ForContext("Stack", report.Stack)
            .ForContext("UserAgent", report.UserAgent)
            .Warning("client error {App} {Route} {ErrorMessage}", report.App, report.Route, report.Message);
        return Results.StatusCode(StatusCodes.Status202Accepted);
    }

    private static async Task CountAsync(HttpContext httpContext, IClientRateLimiter limiter, ClientRateLimits limits, Serilog.ILogger log)
    {
        if (ClientAddress.Of(httpContext) is not { } address)
        {
            return;
        }

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(httpContext.RequestAborted);
        timeout.CancelAfter(CounterTimeout);
        try
        {
            await limiter.HitAsync("client_errors.ip", address, limits.ClientErrorsPerIpPerHour, timeout.Token);
        }
        catch (Exception e) when (e is not (DomainRuleViolationException or PostgresException { IsTransient: false }) && !httpContext.RequestAborted.IsCancellationRequested)
        {
            // The database is away or slow; the gateway's own throttle still holds. A statement it refuses is our fault: 500.
            log.Warning(e, "A client error was not counted");
        }
    }

    private static async Task<ReadOnlyMemory<byte>> ReadBodyAsync(HttpRequest request, CancellationToken cancellationToken)
    {
        if (request.ContentLength > MaxBodyBytes)
        {
            throw TooLarge();
        }

        // One byte more than the cap, for a body that does not declare its length.
        var buffer = new byte[MaxBodyBytes + 1];
        var read = await request.Body.ReadAtLeastAsync(buffer, buffer.Length, throwOnEndOfStream: false, cancellationToken);
        return read > MaxBodyBytes ? throw TooLarge() : buffer.AsMemory(0, read);
    }

    private static DomainRuleViolationException TooLarge() =>
        new(ViolationKind.PayloadTooLarge, "client_error.too_large", "The report is larger than 8 KB.");

    private sealed partial record Report(string App, string Version, string Route, string Message, string? Stack, string? UserAgent)
    {
        private static readonly char[] QueryOrFragment = ['?', '#'];

        public static Report Parse(ReadOnlyMemory<byte> body)
        {
            try
            {
                using var document = JsonDocument.Parse(body);
                var root = document.RootElement;
                if (root.ValueKind != JsonValueKind.Object)
                {
                    throw Invalid("body");
                }

                var app = Required(root, "app");
                var version = Required(root, "version");
                var route = Required(root, "route").Split(QueryOrFragment)[0];
                return new Report(
                    app is "admin-web" or "client-web" ? app : throw Invalid("app"),
                    Commit().IsMatch(version) ? version : ClientErrorText.ScrubAndCut(version, 64),
                    string.IsNullOrWhiteSpace(route) ? "unknown" : ClientErrorText.ScrubAndCut(route, 200),
                    ClientErrorText.ScrubAndCut(Required(root, "message"), 500),
                    Cut(Optional(root, "stack"), 4_000),
                    Cut(Optional(root, "userAgent"), 300));
            }
            catch (Exception e) when (e is JsonException or InvalidOperationException)
            {
                // Not JSON, or a text that is not valid Unicode.
                throw Invalid("body");
            }
        }

        private static string? Cut(string? text, int length) => text is null ? null : ClientErrorText.ScrubAndCut(text, length);

        private static string Required(JsonElement root, string name) =>
            Optional(root, name) is { } text && !string.IsNullOrWhiteSpace(text) ? text : throw Invalid(name);

        private static string? Optional(JsonElement root, string name)
        {
            if (!root.TryGetProperty(name, out var value) || value.ValueKind == JsonValueKind.Null)
            {
                return null;
            }

            return value.ValueKind == JsonValueKind.String ? value.GetString() : throw Invalid(name);
        }

        private static DomainRuleViolationException Invalid(string field) =>
            new(ViolationKind.Validation, "client_error.invalid", "The report is not one of an app's errors.", field);

        // The build is a commit, which would otherwise look like an id.
        [GeneratedRegex("^[0-9a-f]{7,40}$")]
        private static partial Regex Commit();
    }
}
