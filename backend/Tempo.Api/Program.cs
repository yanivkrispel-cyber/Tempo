using System.IO.Compression;
using Amazon.S3;
using Amazon.Lambda.AspNetCoreServer.Hosting;
using Serilog;
using Serilog.Events;
using Serilog.Formatting.Compact;
using Tempo.Api.DependencyInjection;
using Tempo.Api.Endpoints;
using Tempo.Platform.Modules.Media;
using Tempo.Api.Middleware;
using Amazon.SQS;
using Microsoft.AspNetCore.ResponseCompression;
using Tempo.Api.Notifications;
using Tempo.Platform.Modules.Notifications.Application;
using Tempo.Platform.BuildingBlocks.Diagnostics;
using Tempo.Platform.Modules.Identity.Application;

// P-1 (board #445): the cold start's steps, from the process start to the end of the first request.
var mainStarted = DateTimeOffset.UtcNow;
ColdStart.Current.Record("init.runtime", ColdStart.ProcessStart(), mainStarted);

// Covers startup only. The host builds its own logger below and leaves this
// one alone, because a reloadable bootstrap logger can be frozen once per
// process and test hosts start in parallel in one process.
Log.Logger = new LoggerConfiguration()
    .Enrich.FromLogContext()
    .WriteTo.Console(new RenderedCompactJsonFormatter())
    .CreateLogger();

try
{
    var builder = WebApplication.CreateBuilder(args);

    // Runs as a normal Kestrel app locally; auto-detects the Lambda
    // environment and switches to the HTTP API v2 event source there.
    builder.Services.AddAWSLambdaHosting(LambdaEventSource.HttpApi);

    builder.Host.UseSerilog(
        (context, _, configuration) => configuration
            .ReadFrom.Configuration(context.Configuration)
            // ASP.NET's "Request starting/finished" lines carry the query string, and a search term is a name, a
            // phone or an email (#541). Serilog's request line below logs the path, status and time only.
            .MinimumLevel.Override("Microsoft.AspNetCore.Hosting.Diagnostics", LogEventLevel.Warning)
            .Enrich.FromLogContext()
            .Enrich.WithProperty("service", "tempo-api")
            .Enrich.WithProperty("environment", Environment.GetEnvironmentVariable("TEMPO_ENVIRONMENT") ?? "local")
            .WriteTo.Console(new RenderedCompactJsonFormatter()),
        preserveStaticLogger: true);

    builder.Services.AddTempoApi();
    // Pictures (docs/33 section 6, D17): the environment's bucket when deployed, none locally.
    builder.Services.AddSingleton<IMediaStore>(builder.Configuration["MEDIA_BUCKET"] is { Length: > 0 } bucket
        ? new S3MediaStore(new AmazonS3Client(), bucket)
        : new UnavailableMediaStore());
    builder.Services.AddCognitoAuthentication(builder.Configuration);
    // #683 (board #708 K4): JSON answers are gzipped when the caller accepts it; a past-bookings page was 24.8 KB, more
    // than TCP's first flight. Gzip only, since the Lambda adapter base64-encodes a gzip body for API Gateway. Over HTTPS
    // too: every protected answer needs a bearer token the browser never adds by itself, so BREACH has no way in.
    builder.Services.AddResponseCompression(options =>
    {
        options.EnableForHttps = true;
        options.Providers.Add<GzipCompressionProvider>();
    });
    builder.Services.Configure<GzipCompressionProviderOptions>(options => options.Level = CompressionLevel.Fastest);

    var app = builder.Build();
    // A TEMPO_TERMS_VERSION the table can't hold stops the host here, so the deploy goes red instead of every sign-in
    // answering 500 later (the singleton is otherwise built on the first /session).
    _ = app.Services.GetRequiredService<TermsVersion>();
    var hostBuilt = DateTimeOffset.UtcNow;
    ColdStart.Current.Record("init.host-build", mainStarted, hostBuilt);

    // Deployed, the work queue's URL is set and requests reach the worker at once; locally and in tests nothing
    // is sent (docs/30 section 8).
    if (app.Configuration["WORK_QUEUE_URL"] is { Length: > 0 } workQueueUrl)
    {
        var signal = new SqsNotificationSignal(new AmazonSQSClient(), workQueueUrl, app.Services.GetRequiredService<ILogger<SqsNotificationSignal>>());
        NotificationSignal.Send = signal.SendAsync;
    }

    app.UseMiddleware<ColdStartMiddleware>();
    // Where WebApplication would put it anyway (ahead of everything), but inside the timeline, so the first request's
    // endpoint and matcher building shows as `request.routing` (P-1).
    app.UseRouting();
    app.Use(ColdStartMiddleware.MarkAfterRouting);
    app.UseResponseCompression();
    app.UseMiddleware<CorrelationIdMiddleware>();
    app.UseMiddleware<NoStoreByDefaultMiddleware>();
    app.UseMediaLinks();
    app.UseExceptionHandler();
    // Without an explicit logger, request events go to the static startup logger.
    app.UseSerilogRequestLogging(options => options.Logger = app.Services.GetRequiredService<Serilog.ILogger>());
    app.Use(ColdStartMiddleware.MarkBeforeAuthentication);
    app.UseAuthentication();
    app.UseAuthorization();
    app.Use(ColdStartMiddleware.MarkAfterAuthorization);

    // The contract is public (contracts/openapi in a public repo); ArchitectureTests lists every anonymous route.
    app.MapOpenApi().AllowAnonymous();
    app.MapHealthEndpoints();
    app.MapClientErrorEndpoints();
    app.MapAccountEndpoints();
    app.MapOrganizationEndpoints();
    app.MapBrandEndpoints();
    app.MapPublicStudioEndpoints();
    app.MapMarketingEndpoints();
    app.MapRoleEndpoints();
    app.MapOwnershipEndpoints();
    app.MapPeopleEndpoints();
    app.MapPeopleImportEndpoints();
    app.MapSupportEndpoints();
    app.MapPassImportEndpoints();
    app.MapTagsAndNotesEndpoints();
    app.MapConsentEndpoints();
    app.MapPersonLifecycleEndpoints();
    app.MapScheduleEndpoints();
    app.MapClosureEndpoints();
    app.MapPassEndpoints();
    app.MapBookingEndpoints();
    app.MapSpotEndpoints();
    app.MapBuddyEndpoints();
    app.MapMediaEndpoints();
    app.MapInstructorEndpoints();
    app.MapCheckinEndpoints();
    app.MapInsightEndpoints();
    app.MapProgressEndpoints();
    app.MapHomeEndpoints();
    app.MapReportEndpoints();
    app.MapHealthDeclarationEndpoints();
    app.MapClassEndpoints();
    app.MapNotificationEndpoints();
    app.MapBillingEndpoints();
    app.MapInvitationEndpoints();
    app.MapPlatformEndpoints();
    app.MapEndpointModules();
    ColdStart.Current.Record("init.pipeline", hostBuilt, DateTimeOffset.UtcNow);
    ColdStartWarmUp.Start(app);

    await app.RunAsync();
}
finally
{
    await Log.CloseAndFlushAsync();
}

// Exposes the implicit Program class to Tempo.UnitTests' WebApplicationFactory<Program>.
public partial class Program
{
    protected Program()
    {
    }
}

