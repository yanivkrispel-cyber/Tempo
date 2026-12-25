using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using NSubstitute;
using NSubstitute.ExceptionExtensions;
using Serilog;
using Serilog.Core;
using Serilog.Events;
using Serilog.Formatting.Compact;
using Tempo.Platform.BuildingBlocks.Errors;
using Tempo.Platform.BuildingBlocks.RateLimits;
using Xunit;

namespace Tempo.UnitTests.Api;

/// <summary>
/// `POST /api/v1/client-errors` (board #746, K3): an app's error becomes one log line, without a sign-in, and nothing a
/// person could be known by gets into that line. Invented names and example.com only.
/// </summary>
[Collection(ApiHostGroup.Name)]
public sealed class ClientErrorEndpointTests
{
    private const string Address = "198.51.100.7";

    // Built here so that no scanner takes it for a real token.
    private static readonly string Jwt = string.Join('.', "eyJhbGciOiJSUzI1NiJ9", "eyJzdWIiOiJ1c2VyLTEyMyJ9", "c2lnbmF0dXJlLWJ5dGVz");

    [Fact]
    public async Task AReport_IsAnswered202_AndIsOneLogLine()
    {
        using var host = new Host();

        var response = await host.PostAsync(Report(stack: "TypeError: x is undefined\n    at Page (https://app.example.com/assets/index-a1.js:1:200)", userAgent: "Mozilla/5.0 Chrome/131.0.0.0"));

        response.StatusCode.Should().Be(HttpStatusCode.Accepted);
        (await response.Content.ReadAsStringAsync()).Should().BeEmpty();
        var line = host.Lines.Should().ContainSingle().Subject;
        line.GetProperty("App").GetString().Should().Be("client-web");
        line.GetProperty("Version").GetString().Should().Be("4f2a9c1");
        line.GetProperty("Route").GetString().Should().Be("/o/:slug/people/:personId");
        line.GetProperty("ErrorMessage").GetString().Should().Be("TypeError - x is undefined");
        line.GetProperty("Stack").GetString().Should().Contain("at Page (https://app.example.com/assets/index-a1.js:1:200)");
        line.GetProperty("UserAgent").GetString().Should().Be("Mozilla/5.0 Chrome/131.0.0.0");
    }

    [Fact]
    public async Task AnEmailOrATokenInAnyField_NeverReachesTheLog()
    {
        using var host = new Host();
        var secret = $"noga.levi@example.com {Jwt} 050-123-4567 0197a5c2-7b1e-7c4d-9a55-0d6f1c2b3a4e";

        var response = await host.PostAsync(Report(
            version: $"dev {secret}",
            route: $"/people/noga.levi@example.com/{Jwt}/0197a5c2-7b1e-7c4d-9a55-0d6f1c2b3a4e/0501234567",
            message: $"failed for {secret}",
            stack: $"Error: {secret}\n    at fetch (https://app.example.com/callback?code=abc-secret-code&state=1)",
            userAgent: $"Agent {secret}"));

        response.StatusCode.Should().Be(HttpStatusCode.Accepted);
        host.Written.Should().ContainSingle();
        host.Written.Single().Should()
            .NotContain("noga").And.NotContain("levi").And.NotContain("example.com ").And.NotContain("eyJ")
            .And.NotContain("c2lnbmF0dXJl").And.NotContain("4567").And.NotContain("0197a5c2").And.NotContain("abc-secret-code");
    }

    [Fact]
    public async Task AnEmailAcrossTheCut_IsScrubbedBeforeTheCut()
    {
        using var host = new Host();

        await host.PostAsync(Report(message: new string('x', 489) + " noga.levi@example.com"));

        host.Written.Single().Should().NotContain("noga");
    }

    [Fact]
    public async Task AFieldThatIsNotInTheContract_IsDropped()
    {
        using var host = new Host();

        await host.PostAsync("""{"app":"admin-web","version":"dev","route":"/","message":"boom","studio":"Harbor Yoga","user":{"name":"Noga"}}""");

        host.Written.Single().Should().NotContain("Harbor").And.NotContain("Noga");
    }

    [Fact]
    public async Task LongTexts_AreCut_AndARouteLosesItsQuery()
    {
        using var host = new Host();

        var response = await host.PostAsync(Report(
            version: new string('v', 70), route: "/login?next=/members#top", message: Words(600), stack: Words(4_200), userAgent: Words(400)));

        response.StatusCode.Should().Be(HttpStatusCode.Accepted);
        var line = host.Lines.Single();
        line.GetProperty("Version").GetString()!.Length.Should().BeLessThanOrEqualTo(64);
        line.GetProperty("Route").GetString().Should().Be("/login");
        line.GetProperty("ErrorMessage").GetString().Should().HaveLength(500);
        line.GetProperty("Stack").GetString().Should().HaveLength(4_000);
        line.GetProperty("UserAgent").GetString().Should().HaveLength(300);
    }

    [Theory]
    [InlineData("?next=/members")]
    [InlineData("#top")]
    [InlineData(" ?x")]
    public async Task ARouteThatIsOnlyAQuery_IsUnknown(string route)
    {
        using var host = new Host();

        await host.PostAsync(Report(route: route));

        host.Lines.Single().GetProperty("Route").GetString().Should().Be("unknown");
    }

    [Theory]
    [InlineData("")]
    [InlineData("not json")]
    [InlineData("[]")]
    [InlineData("null")]
    [InlineData("""{"version":"dev","route":"/","message":"boom"}""")]
    [InlineData("""{"app":"other-web","version":"dev","route":"/","message":"boom"}""")]
    [InlineData("""{"app":"client-web","route":"/","message":"boom"}""")]
    [InlineData("""{"app":"client-web","version":"dev","message":"boom"}""")]
    [InlineData("""{"app":"client-web","version":"dev","route":"/","message":"  "}""")]
    [InlineData("""{"app":"client-web","version":"dev","route":"/","message":7}""")]
    [InlineData("""{"app":"client-web","version":"dev","route":"/","message":"\ud800"}""")]
    [InlineData("""{"app":"client-web","version":"dev","route":"/","message":"boom","stack":{}}""")]
    public async Task ABodyThatIsNotAReport_Is400_CountedButNotLogged(string body)
    {
        using var host = new Host();

        var response = await host.PostAsync(body);

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await CodeAsync(response)).Should().Be("client_error.invalid");
        host.Written.Should().BeEmpty();
        host.Limiter.ReceivedCalls().Should().ContainSingle("bad bodies spend the address's hour too");
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ABodyOver8Kb_Is413_WithOrWithoutItsLength(bool declaresLength)
    {
        using var host = new Host();

        var response = await host.PostAsync(Report(stack: new string('x', 8_192)), declaresLength);

        response.StatusCode.Should().Be(HttpStatusCode.RequestEntityTooLarge);
        (await CodeAsync(response)).Should().Be("client_error.too_large");
        host.Written.Should().BeEmpty();
        host.Limiter.ReceivedCalls().Should().ContainSingle();
    }

    [Fact]
    public async Task ABodyOfExactly8Kb_IsTaken()
    {
        using var host = new Host();
        var report = Report(stack: string.Empty);
        var full = Report(stack: new string('-', 8_192 - Encoding.UTF8.GetByteCount(report)));
        Encoding.UTF8.GetByteCount(full).Should().Be(8_192);

        (await host.PostAsync(full)).StatusCode.Should().Be(HttpStatusCode.Accepted);
    }

    [Fact]
    public async Task ReportsAreCountedPerAddress_AndTheLimitIs429WithoutALine()
    {
        using var host = new Host();
        await host.PostAsync(Report());
        await host.Limiter.Received(1).HitAsync("client_errors.ip", Address, ClientRateLimits.Defaults.ClientErrorsPerIpPerHour, Arg.Any<CancellationToken>());
        host.Written.Clear();
        host.Limiter.HitAsync(default!, default!, default, default).ThrowsAsyncForAnyArgs(
            new DomainRuleViolationException(ViolationKind.TooManyRequests, "rate_limited", "Too many requests.") { RetryAfter = TimeSpan.FromMinutes(5) });

        var response = await host.PostAsync(Report());

        response.StatusCode.Should().Be(HttpStatusCode.TooManyRequests);
        response.Headers.RetryAfter!.Delta.Should().Be(TimeSpan.FromMinutes(5));
        host.Written.Should().BeEmpty();
    }

    [Fact]
    public async Task WhenTheCounterCannotBeReached_TheReportIsStillLogged()
    {
        // The database being down is exactly when the apps have something to report.
        using var host = new Host();
        host.Limiter.HitAsync(default!, default!, default, default).ThrowsAsyncForAnyArgs(new TimeoutException("no database"));

        (await host.PostAsync(Report())).StatusCode.Should().Be(HttpStatusCode.Accepted);

        host.Written.Should().ContainSingle();
    }

    [Fact]
    public async Task WhenTheDatabaseRefusesTheCount_ItIs500_SoTheMistakeIsSeen()
    {
        using var host = new Host();
        host.Limiter.HitAsync(default!, default!, default, default).ThrowsAsyncForAnyArgs(new PostgresException("refused", "ERROR", "ERROR", "23514"));

        (await host.PostAsync(Report())).StatusCode.Should().Be(HttpStatusCode.InternalServerError);
    }

    [Fact]
    public async Task ATokenSentWithTheReport_IsIgnored()
    {
        using var host = new Host();

        var response = await host.PostAsync(Report(), token: Jwt);

        response.StatusCode.Should().Be(HttpStatusCode.Accepted);
        host.Written.Single().Should().NotContain("eyJ").And.NotContain(Address);
    }

    private static string Words(int length) => string.Concat(Enumerable.Repeat("word ", (length / 5) + 1))[..length];

    private static string Report(
        string version = "4f2a9c1",
        string route = "/o/:slug/people/:personId",
        string message = "TypeError - x is undefined",
        string? stack = null,
        string? userAgent = null) =>
        JsonSerializer.Serialize(new { app = "client-web", version, route, message, stack, userAgent });

    private static async Task<string?> CodeAsync(HttpResponseMessage response) =>
        JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.GetProperty("code").GetString();

    /// <summary>The API with the limiter replaced and every line of this endpoint kept as CloudWatch would get it.</summary>
    private sealed class Host : IDisposable
    {
        private readonly LineSink sink = new();
        private readonly Logger logger;
        private readonly TestApi api;

        public Host()
        {
            logger = new LoggerConfiguration().WriteTo.Sink(sink).CreateLogger();
            api = new TestApi(configure: services =>
            {
                services.AddSingleton<ILogger>(logger);
                services.AddSingleton(Limiter);
                services.AddSingleton<IStartupFilter, FixedAddress>();
            });
        }

        public IClientRateLimiter Limiter { get; } = Substitute.For<IClientRateLimiter>();

        public ConcurrentQueue<string> Written => sink.Lines;

        public IReadOnlyList<JsonElement> Lines => [.. Written.Select(line => JsonDocument.Parse(line).RootElement)];

        public async Task<HttpResponseMessage> PostAsync(string body, bool declaresLength = true, string? token = null)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/client-errors");
            request.Content = declaresLength ? new StringContent(body) : new StreamContent(new UnknownLength(Encoding.UTF8.GetBytes(body)));
            request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
            request.Headers.TransferEncodingChunked = declaresLength ? null : true;
            if (token is not null)
            {
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            }

            return await api.CreateClient().SendAsync(request);
        }

        public void Dispose()
        {
            api.Dispose();
            logger.Dispose();
        }
    }

    private sealed class UnknownLength(byte[] bytes) : MemoryStream(bytes)
    {
        public override bool CanSeek => false;
    }

    private sealed class LineSink : ILogEventSink
    {
        private static readonly RenderedCompactJsonFormatter Formatter = new();

        public ConcurrentQueue<string> Lines { get; } = new();

        public void Emit(LogEvent logEvent)
        {
            if (!logEvent.MessageTemplate.Text.StartsWith("client error", StringComparison.Ordinal))
            {
                return;
            }

            using var line = new StringWriter(CultureInfo.InvariantCulture);
            Formatter.Format(logEvent, line);
            Lines.Enqueue(line.ToString());
        }
    }

    private sealed class FixedAddress : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use((context, following) =>
            {
                context.Connection.RemoteIpAddress = IPAddress.Parse(Address);
                return following(context);
            });
            next(app);
        };
    }
}
