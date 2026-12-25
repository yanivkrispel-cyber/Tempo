using System.Globalization;
using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using FluentAssertions;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;
using Npgsql;
using Tempo.Api.DependencyInjection;
using Tempo.IntegrationTests.DatabaseMigrator;
using Tempo.Platform.BuildingBlocks.Persistence;
using Tempo.Platform.Modules.Identity.Application;
using Tempo.Platform.Modules.PlatformAdmin.Export;
using Xunit;

namespace Tempo.IntegrationTests.Api;

/// <summary>
/// The whole-studio export (docs/41 sections 2 to 5, docs/43 section 4, board #708 K3) through the real API host and
/// PostgreSQL 18: two studios with people, notes, passes and bookings; the export of one holds nothing of the other,
/// its row counts match the database, its cells are escaped all the way through, no internal id leaves, and only a
/// registered operator with a recent sign-in gets it. Fictional data only.
/// </summary>
public sealed partial class StudioExportFlowTests(PostgresFixture postgres) : IClassFixture<PostgresFixture>, IDisposable
{
    private const string CustomerIssuer = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_Customers";
    private const string OperatorIssuer = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_Operators";

    private static readonly string[] Files =
        ["README.txt", "bookings.csv", "classes.csv", "notes.csv", "passes.csv", "people.csv", "products.csv", "sessions.csv"];

    private readonly RSA rsa = RSA.Create(2048);

    public void Dispose() => rsa.Dispose();

    [Fact]
    public async Task TheExportOfOneStudio_HoldsItsDataOnly_Escaped_WithCountsThatMatch()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        using var factory = Factory(db);
        var client = factory.CreateClient();
        var alpha = await StudioAsync(client, db, "alpha", "סטודיו אלפא", "Alfa");
        var bravo = await StudioAsync(client, db, "bravo", "סטודיו בראבו", "Brvo");
        await RegisterOperatorAsync(db);
        // The studio's own contact goes back with it in README.txt; the other studio's stays out.
        await db.AsMasterAsync("UPDATE organizations.organizations SET contact_phone = '+97231234567', contact_email = 'desk-alfa@example.com' WHERE id = $1", alpha);
        await db.AsMasterAsync("UPDATE organizations.organizations SET contact_email = 'desk-brvo@example.com' WHERE id = $1", bravo);

        var response = await RawAsync(client, HttpMethod.Post, $"/api/v1/platform/organizations/{alpha}/export", Operator("kris", freshSignIn: true));

        var body = await response.Content.ReadAsByteArrayAsync();
        response.StatusCode.Should().Be(HttpStatusCode.OK, Encoding.UTF8.GetString(body));
        response.Content.Headers.ContentType!.MediaType.Should().Be("application/zip");
        response.Content.Headers.ContentDisposition!.ToString().Should().MatchRegex("^attachment; filename=\"tempo-export-e2e-alpha-\\d{4}-\\d{2}-\\d{2}\\.zip\"$");

        var files = Unzip(body);
        files.Keys.Order(StringComparer.Ordinal).Should().Equal(Files, "the file list of docs/41 section 2, and no health declarations");
        foreach (var (name, bytes) in files)
        {
            bytes.Take(3).Should().Equal([0xEF, 0xBB, 0xBF], $"{name} is UTF-8 with a BOM so Excel shows Hebrew");
        }

        var text = files.ToDictionary(f => f.Key, f => Encoding.UTF8.GetString(f.Value, 3, f.Value.Length - 3));
        var all = string.Concat(text.Values);

        // Nothing of the other studio (compared without case), no sign-in data, and none of Tempo's internal ids.
        var lower = all.ToLowerInvariant();
        lower.Should().NotContain("brvo").And.NotContain("בראבו").And.NotContain("bravo").And.NotContain(bravo.ToString().ToLowerInvariant());
        lower.Should().NotContain("login-alfa@example.com", "the export reads no identity table, so a login's email stays out");
        GuidPattern().IsMatch(all).Should().BeFalse("rows link by a per-export row id, never by Tempo's internal ids");
        all.Should().NotContain("health-secret", "health declarations stay out (docs/41 section 6)");

        // The counts match the database, and the response says them too.
        var counts = response.Headers.GetValues("X-Tempo-Export-Counts").Single();
        foreach (var (file, table) in new[]
                 {
                     ("people", "people.people"), ("notes", "people.person_notes"), ("passes", "scheduling.passes"),
                     ("products", "scheduling.pass_products"), ("classes", "scheduling.class_types"),
                     ("sessions", "scheduling.sessions"), ("bookings", "scheduling.bookings")
                 })
        {
            var expected = (long)(await db.AsMasterAsync($"SELECT count(*) FROM {table} WHERE organization_id = $1", alpha))!;
            expected.Should().BeGreaterThan(0, $"the seed fills {table}");
            DataRows(text[$"{file}.csv"]).Should().Be((int)expected, $"{file}.csv holds every row of {table}");
            counts.Should().Contain($"{file}={expected}");
        }

        // People who left are the studio's records too: a removed membership, and a person with a login.
        text["people.csv"].Should().Contain("עזבה Alfa,").And.Contain(",client,removed,");
        text["people.csv"].Should().MatchRegex("מחוברת Alfa,[^\r\n]*,client,active,join_link,true,");

        // The escaping holds through the whole path.
        text["people.csv"].Should().Contain("\"'=HYPERLINK(\"\"http://example.com\"\",\"\"Alfa\"\")\"");
        text["people.csv"].Should().Contain("'+972501234567", "a phone in E.164 starts with + and is a text cell");
        text["people.csv"].Should().Contain("\"בוקר, Alfa\"");
        text["notes.csv"].Should().Contain("\"שורה אחת Alfa\nשורה \"\"שתיים\"\", עם פסיק\"");
        text["notes.csv"].Should().Contain("'-Alfa נראה כמו מספר");
        text["notes.csv"].Should().Contain(",owner,", "the author by role, never by name (docs/34 section 9)");
        text["passes.csv"].Should().Contain(",10,2,8,", "entries, used and left are typed numbers");
        text["products.csv"].Should().Contain("120.00");

        // Rows link across files by the export's own ids.
        text["people.csv"].Should().Contain("\r\nP1,");
        text["bookings.csv"].Should().MatchRegex(",S\\d+,P\\d+,");
        text["README.txt"].Should().Contain("סטודיו אלפא").And.Contain("people.csv").And.Contain("הצהרות בריאות");
        text["README.txt"].Should().Contain("פרטי הקשר של הסטודיו: טלפון: +97231234567, מייל: desk-alfa@example.com");

        // The audit records who and how many, never the content.
        var audit = (string)(await db.AsMasterAsync(
            "SELECT actor_type || ' ' || data::text FROM audit.audit_events WHERE organization_id = $1 AND action = 'organization.exported'",
            alpha))!;
        audit.Should().StartWith("operator ").And.Contain("\"people\"").And.NotContain("Alfa").And.NotContain("דנה");
    }

    [Fact]
    public async Task TheApplicationRole_ScopedToOneStudio_CountsOnlyItsRows_EvenWithoutAFilter()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        using var factory = Factory(db);
        var client = factory.CreateClient();
        var alpha = await StudioAsync(client, db, "scoped", "סטודיו אחד", "Scpd");
        await StudioAsync(client, db, "other", "סטודיו אחר", "Othr");

        foreach (var table in new[] { "people.contact_points", "people.person_notes" })
        {
            var all = (long)(await db.AsMasterAsync($"SELECT count(*) FROM {table}"))!;
            var own = (long)(await db.AsMasterAsync($"SELECT count(*) FROM {table} WHERE organization_id = $1", alpha))!;
            own.Should().BeLessThan(all, $"the other studio has rows in {table} too");

            await using var connection = new NpgsqlConnection(db.ConnectionString(DatabaseRole.Application));
            await connection.OpenAsync();
            await using var transaction = await connection.BeginTransactionAsync();
            await using (var scope = new NpgsqlCommand("SELECT set_config('app.organization_id', $1, true), set_config('app.user_account_id', '', true)", connection, transaction))
            {
                scope.Parameters.Add(new NpgsqlParameter { Value = alpha.ToString() });
                await scope.ExecuteNonQueryAsync();
            }

            await using var count = new NpgsqlCommand($"SELECT count(*) FROM {table}", connection, transaction);
            ((long)(await count.ExecuteScalarAsync())!).Should().Be(own, $"row-level security keeps {table} inside the studio");
        }
    }

    [Fact]
    public async Task AnExportOverTheCeiling_Is413_AndIsNotAudited()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        using var factory = Factory(db, maxZipBytes: 100);
        var client = factory.CreateClient();
        var alpha = await StudioAsync(client, db, "large", "סטודיו גדול", "Lrge");
        await RegisterOperatorAsync(db);

        var response = await RawAsync(client, HttpMethod.Post, $"/api/v1/platform/organizations/{alpha}/export", Operator("kris", freshSignIn: true));

        response.StatusCode.Should().Be(HttpStatusCode.RequestEntityTooLarge);
        (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString().Should().Be("export.too_large");
        (await db.AsMasterAsync("SELECT count(*) FROM audit.audit_events WHERE action = 'organization.exported'")).Should().Be(0L);
    }

    [Fact]
    public async Task OnlyARegisteredOperatorWithARecentSignIn_GetsTheExport_AndAnUnknownStudioIs404()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        using var factory = Factory(db);
        var client = factory.CreateClient();
        var alpha = await StudioAsync(client, db, "guarded", "סטודיו שמור", "Grdd");
        var path = $"/api/v1/platform/organizations/{alpha}/export";

        (await RawAsync(client, HttpMethod.Post, path, Customer("owner"))).StatusCode.Should().Be(HttpStatusCode.Unauthorized, "a customer token is not an operator token");
        (await RawAsync(client, HttpMethod.Post, path, Operator("kris", freshSignIn: true))).StatusCode.Should().Be(HttpStatusCode.Forbidden, "the operator is not registered yet");

        await RegisterOperatorAsync(db);
        var stale = await RawAsync(client, HttpMethod.Post, path, Operator("kris", freshSignIn: false));
        stale.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await stale.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString().Should().Be("auth.step_up_required");

        var unknown = await RawAsync(client, HttpMethod.Post, $"/api/v1/platform/organizations/{Guid.CreateVersion7()}/export", Operator("kris", freshSignIn: true));
        unknown.StatusCode.Should().Be(HttpStatusCode.NotFound);

        (await db.AsMasterAsync("SELECT count(*) FROM audit.audit_events WHERE action = 'organization.exported'")).Should().Be(0L, "nothing was exported");
    }

    /// <summary>A studio opened through the API by its own owner, then filled as the superuser.</summary>
    private async Task<Guid> StudioAsync(HttpClient client, MigratedDatabase db, string name, string displayName, string mark)
    {
        var owner = $"owner-{name}";
        await SendAsync(client, HttpMethod.Post, "/api/v1/session", Customer(owner));
        var studio = await SendAsync(client, HttpMethod.Post, "/api/v1/organizations", Customer(owner), new { displayName, slug = $"e2e-{name}" }, HttpStatusCode.Created);
        var id = studio.GetProperty("id").GetGuid();
        await db.AsMasterAsync(
            """
            DO $seed$
            DECLARE
                org uuid := '__ORG__';
                owner_membership uuid := (SELECT id FROM organizations.memberships WHERE organization_id = '__ORG__' AND role = 'owner');
                dana uuid := gen_random_uuid();
                formula uuid := gen_random_uuid();
                gone uuid := gen_random_uuid();
                tag uuid := gen_random_uuid();
                room uuid := gen_random_uuid();
                class_type uuid := gen_random_uuid();
                past_session uuid := gen_random_uuid();
                next_session uuid := gen_random_uuid();
                product uuid := gen_random_uuid();
                pass uuid := gen_random_uuid();
                left_account uuid := gen_random_uuid();
                left_membership uuid := gen_random_uuid();
                login_account uuid := gen_random_uuid();
                login_membership uuid := gen_random_uuid();
            BEGIN
                INSERT INTO identity.user_accounts (id, status, email, email_verified, identity_synced_at, created_at, updated_at) VALUES
                    (left_account, 'active', lower('left-__MARK__@example.com'), true, now(), now(), now()),
                    (login_account, 'active', lower('login-__MARK__@example.com'), true, now(), now(), now());
                INSERT INTO organizations.memberships (organization_id, id, user_account_id, role, status, created_at, updated_at) VALUES
                    (org, left_membership, left_account, 'client', 'removed', now(), now()),
                    (org, login_membership, login_account, 'client', 'active', now(), now());
                INSERT INTO people.people (organization_id, id, display_name, status, source, membership_id, created_at, updated_at) VALUES
                    (org, gen_random_uuid(), 'עזבה __MARK__', 'archived', 'join_link', left_membership, now() - interval '4 days', now());
                INSERT INTO people.people (organization_id, id, display_name, status, source, membership_id, user_account_id, created_at, updated_at) VALUES
                    (org, gen_random_uuid(), 'מחוברת __MARK__', 'active', 'join_link', login_membership, login_account, now() - interval '4 days', now());
                INSERT INTO people.people (organization_id, id, given_name, family_name, display_name, birth_date, status, source, created_at, updated_at) VALUES
                    (org, dana, 'דנה', '__MARK__', 'דנה __MARK__', '1990-05-01', 'active', 'staff_created', now() - interval '3 days', now()),
                    (org, formula, NULL, NULL, '=HYPERLINK("http://example.com","__MARK__")', NULL, 'active', 'import', now() - interval '2 days', now()),
                    (org, gone, NULL, NULL, 'לשעבר __MARK__', NULL, 'archived', 'staff_created', now() - interval '1 day', now());
                INSERT INTO people.contact_points (organization_id, id, person_id, type, value, is_primary, verified, created_at, updated_at) VALUES
                    (org, gen_random_uuid(), dana, 'email', lower('dana-__MARK__@example.com'), true, false, now(), now()),
                    (org, gen_random_uuid(), dana, 'phone', '+972501234567', true, false, now(), now());
                INSERT INTO people.consents (organization_id, id, person_id, purpose, channel, state, method, text_version, occurred_at) VALUES
                    (org, gen_random_uuid(), dana, 'marketing', 'email', 'granted', 'self', 'v1', now() - interval '1 hour'),
                    (org, gen_random_uuid(), dana, 'marketing', 'email', 'withdrawn', 'self', 'v1', now());
                INSERT INTO people.tags (organization_id, id, name, color, created_at, updated_at) VALUES (org, tag, 'בוקר, __MARK__', 1, now(), now());
                INSERT INTO people.person_tags (organization_id, person_id, tag_id, created_at) VALUES (org, dana, tag, now());
                INSERT INTO people.person_notes (organization_id, id, person_id, author_membership_id, author_role, body, created_at) VALUES
                    (org, gen_random_uuid(), dana, owner_membership, 'owner', E'שורה אחת __MARK__\nשורה "שתיים", עם פסיק', now()),
                    (org, gen_random_uuid(), formula, owner_membership, 'owner', '-__MARK__ נראה כמו מספר', now());
                INSERT INTO people.health_declarations (organization_id, id, person_id, form_version, signer_role, has_yes, signed_at, expires_at, key_version, answers_ciphertext, signed_name_ciphertext, created_at)
                    VALUES (org, gen_random_uuid(), dana, 1, 'self', true, now(), now() + interval '1 year', 1, convert_to('health-secret', 'UTF8'), convert_to('health-secret', 'UTF8'), now());

                INSERT INTO scheduling.rooms (organization_id, id, name, default_capacity, status, created_at, updated_at) VALUES (org, room, 'חדר __MARK__', 10, 'active', now(), now());
                INSERT INTO scheduling.class_types (organization_id, id, name, category, color, default_minutes, description, status, created_at, updated_at)
                    VALUES (org, class_type, 'פילאטיס __MARK__', 'pilates', 'rose', 50, 'מזרן, כדור', 'active', now(), now());
                INSERT INTO scheduling.sessions (organization_id, id, local_date, class_type_id, starts_at, ends_at, instructor_membership_id, room_id, capacity, booked_count, status, created_at, updated_at) VALUES
                    (org, past_session, current_date - 7, class_type, now() - interval '7 days', now() - interval '7 days' + interval '50 minutes', owner_membership, room, 10, 1, 'scheduled', now(), now()),
                    (org, next_session, current_date + 7, class_type, now() + interval '7 days', now() + interval '7 days' + interval '50 minutes', owner_membership, room, 10, 1, 'scheduled', now(), now());
                INSERT INTO scheduling.pass_products (organization_id, id, kind, name, entries, valid_days, price_agorot, status, created_at, updated_at)
                    VALUES (org, product, 'punch_card', 'כרטיסייה __MARK__', 10, 90, 12000, 'active', now(), now());
                INSERT INTO scheduling.passes (organization_id, id, person_id, product_id, starts_on, ends_on, entries, entries_used, note, status, granted_by, created_at, updated_at)
                    VALUES (org, pass, dana, product, current_date - 10, current_date + 80, 10, 2, 'שולם במזומן __MARK__', 'active', owner_membership, now(), now());
                INSERT INTO scheduling.pass_freezes (organization_id, id, pass_id, starts_on, ends_on, created_by, created_at) VALUES (org, gen_random_uuid(), pass, current_date + 10, current_date + 20, owner_membership, now());
                INSERT INTO scheduling.bookings (organization_id, id, session_id, person_id, status, booked_by, created_at, updated_at) VALUES
                    (org, gen_random_uuid(), past_session, dana, 'attended', owner_membership, now() - interval '8 days', now()),
                    (org, gen_random_uuid(), next_session, formula, 'booked', owner_membership, now(), now());
            END
            $seed$;
            """.Replace("__ORG__", id.ToString(), StringComparison.Ordinal).Replace("__MARK__", mark, StringComparison.Ordinal));
        return id;
    }

    private static async Task RegisterOperatorAsync(MigratedDatabase db) =>
        await db.AsMasterAsync(
            "INSERT INTO platform_admin.operators (id, email, issuer, subject, status, created_at, updated_at) VALUES ($1, 'kris@example.com', $2, 'kris', 'active', now(), now())",
            Guid.CreateVersion7(),
            OperatorIssuer);

    private static Dictionary<string, byte[]> Unzip(byte[] zip)
    {
        using var archive = new ZipArchive(new MemoryStream(zip), ZipArchiveMode.Read);
        var files = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        foreach (var entry in archive.Entries)
        {
            using var stream = entry.Open();
            using var copy = new MemoryStream();
            stream.CopyTo(copy);
            files[entry.FullName] = copy.ToArray();
        }

        return files;
    }

    /// <summary>Rows after the header; a quoted cell may hold a line break, so records are counted outside quotes.</summary>
    private static int DataRows(string csv)
    {
        var records = 0;
        var quoted = false;
        for (var i = 0; i < csv.Length; i++)
        {
            if (csv[i] == '"')
            {
                quoted = !quoted;
            }
            else if (!quoted && csv[i] == '\r' && i + 1 < csv.Length && csv[i + 1] == '\n')
            {
                records++;
            }
        }

        return records - 1;
    }

    [GeneratedRegex("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")]
    private static partial Regex GuidPattern();

    private WebApplicationFactory<Program> Factory(MigratedDatabase db, int? maxZipBytes = null)
    {
        var key = new RsaSecurityKey(rsa) { KeyId = "test-key" };
        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseSetting("DATABASE_APP_CONNECTION_STRING", db.ConnectionString(DatabaseRole.Application));
            builder.UseSetting("DATABASE_PLATFORM_CONNECTION_STRING", db.ConnectionString(DatabaseRole.Platform));
            builder.UseSetting("COGNITO_CLIENT_IDS", "customer-client");
            builder.UseSetting("COGNITO_OPERATOR_CLIENT_IDS", "operator-client");
            builder.ConfigureTestServices(services =>
            {
                foreach (var (scheme, issuer) in new[] { (CognitoAuthentication.CustomerScheme, CustomerIssuer), (CognitoAuthentication.OperatorScheme, OperatorIssuer) })
                {
                    services.PostConfigure<CognitoOptions>(scheme, o => o.Issuer = issuer);
                    services.PostConfigure<JwtBearerOptions>(scheme, o =>
                    {
                        o.Authority = null;
                        o.Configuration = new OpenIdConnectConfiguration { Issuer = issuer };
                        o.Configuration.SigningKeys.Add(key);
                        o.TokenValidationParameters.ValidIssuer = issuer;
                        o.TokenValidationParameters.IssuerSigningKey = key;
                    });
                }

                services.AddSingleton<ICognitoUserReader, FakeCognito>();
                if (maxZipBytes is { } max)
                {
                    services.AddSingleton<IStudioExportService>(sp => new StudioExportService(sp.GetRequiredService<IDataSourceProvider>(), null, max));
                }
            });
        });
    }

    private string Customer(string subject) => Token(CustomerIssuer, "customer-client", subject, freshSignIn: false);

    private string Operator(string subject, bool freshSignIn) => Token(OperatorIssuer, "operator-client", subject, freshSignIn);

    private string Token(string issuer, string clientId, string subject, bool freshSignIn)
    {
        var now = DateTime.UtcNow;
        return new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Issuer = issuer,
            Subject = new ClaimsIdentity(
            [
                new Claim("sub", subject), new Claim("username", subject), new Claim("token_use", "access"), new Claim("client_id", clientId),
                new Claim("auth_time", new DateTimeOffset(freshSignIn ? now.AddMinutes(-1) : now.AddHours(-1)).ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture), ClaimValueTypes.Integer64)
            ]),
            NotBefore = now.AddMinutes(-1),
            IssuedAt = now.AddMinutes(-1),
            Expires = now.AddMinutes(10),
            SigningCredentials = new SigningCredentials(new RsaSecurityKey(rsa) { KeyId = "test-key" }, SecurityAlgorithms.RsaSha256)
        });
    }

    private static async Task<HttpResponseMessage> RawAsync(HttpClient client, HttpMethod method, string path, string token, object? body = null)
    {
        using var request = new HttpRequestMessage(method, path);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (body is not null)
        {
            request.Content = JsonContent.Create(body, body.GetType());
        }

        return await client.SendAsync(request);
    }

    private static async Task<JsonElement> SendAsync(HttpClient client, HttpMethod method, string path, string token, object? body = null, HttpStatusCode expected = HttpStatusCode.OK)
    {
        var response = await RawAsync(client, method, path, token, body);
        var text = await response.Content.ReadAsStringAsync();
        response.StatusCode.Should().Be(expected, $"{method} {path} answered {text}");
        return text.Length == 0 ? default : JsonSerializer.Deserialize<JsonElement>(text);
    }

    private sealed class FakeCognito : ICognitoUserReader
    {
        public Task<CognitoUser> GetAsync(string issuer, string username, CancellationToken cancellationToken) =>
            Task.FromResult(new CognitoUser($"{username}@example.com", true));
    }
}
