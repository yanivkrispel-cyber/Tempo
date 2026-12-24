using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Json;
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
using Xunit;

namespace Tempo.IntegrationTests.Api;

/// <summary>
/// The studio's contact (docs/43 section 3, N-5) through the real API host and a migrated PostgreSQL 18: every member
/// reads it on `GET /organizations/{id}`, only the owner (and admins) change it with `PATCH`, the whole contact is
/// replaced and null clears a field, empty and invalid values are 400 `contact.&lt;field&gt;.invalid`, and one
/// studio's contact never shows in another's. Fictional people and numbers only.
/// </summary>
public sealed class OrganizationContactFlowTests(PostgresFixture postgres) : IClassFixture<PostgresFixture>, IDisposable
{
    private const string CustomerIssuer = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_Customers";

    private static readonly string[] ContactFields = ["phone", "whatsapp", "email", "address"];

    // The four changes below: set every field, rename with "contact": null, clear three, clear the phone.
    private static readonly string[][] AuditedFields = [["phone", "whatsapp", "email", "address"], [], ["whatsapp", "email", "address"], ["phone"]];

    private readonly RSA rsa = RSA.Create(2048);

    public void Dispose() => rsa.Dispose();

    [Fact]
    public async Task TheContact_MembersReadIt_TheOwnerSetsAndClearsIt_AndOtherStudiosNeverSeeIt()
    {
        await using var db = await MigratedDatabase.CreateAsync(postgres);
        using var factory = Factory(db);
        var client = factory.CreateClient();
        var studioA = await StudioAsync(client, "owner", "סטודיו נשימה");
        var studioB = await StudioAsync(client, "other-owner", "סטודיו תנועה");
        await JoinByInvitationAsync(client, studioA, "owner", "noga", "client");

        // 1. Unset: every field is sent, as null, to a member too.
        var before = await SendAsync(client, HttpMethod.Get, studioA, Customer("noga"));
        Contact(before).Should().Equal(null, null, null, null);

        // 2. A member reads it but may not change it.
        (await RawAsync(client, HttpMethod.Patch, studioA, Customer("noga"), new { contact = Input("050-2345678", null, null, null) }))
            .StatusCode.Should().Be(HttpStatusCode.Forbidden);

        // 3. Invalid values are refused by field.
        await ProblemAsync(client, studioA, Input("050-12", null, null, null), "contact.phone.invalid");
        await ProblemAsync(client, studioA, Input(null, "not a phone", null, null), "contact.whatsapp.invalid");
        await ProblemAsync(client, studioA, Input(null, null, "hello@", null), "contact.email.invalid");
        await ProblemAsync(client, studioA, Input(null, null, null, new string('א', 201)), "contact.address.invalid");

        // A WhatsApp number must be a mobile; the address is one line without control or bidi characters.
        await ProblemAsync(client, studioA, Input(null, "03-1234567", null, null), "contact.whatsapp.invalid");
        await ProblemAsync(client, studioA, Input(null, null, null, "הרצל 1\nתל אביב"), "contact.address.invalid");
        await ProblemAsync(client, studioA, Input(null, null, null, "הרצל 1\u202Eתל אביב"), "contact.address.invalid");

        // Every key must be sent: a missing one is not a silent clear.
        await ProblemAsync(client, studioA, new { }, "contact.phone.required");
        await ProblemAsync(client, studioA, new { phone = (string?)null, whatsapp = (string?)null, email = (string?)null }, "contact.address.required");

        // An empty or whitespace-only string is refused too: only null clears a field.
        await ProblemAsync(client, studioA, Input(string.Empty, null, null, null), "contact.phone.invalid");
        await ProblemAsync(client, studioA, Input(null, " ", null, null), "contact.whatsapp.invalid");
        await ProblemAsync(client, studioA, Input(null, null, "  ", null), "contact.email.invalid");
        await ProblemAsync(client, studioA, Input(null, null, null, string.Empty), "contact.address.invalid");

        // 4. The owner sets it with If-Match; phones come back in E.164 and the version moves on.
        var version = before.GetProperty("version").GetString();
        var set = await SendAsync(
            client,
            HttpMethod.Patch,
            studioA,
            Customer("owner"),
            new { contact = Input("050-2345678", "052-3456789", " Hello@Studio.Example ", " הרצל 1, תל אביב ") },
            ifMatch: version);
        Contact(set).Should().Equal("+972502345678", "+972523456789", "hello@studio.example", "הרצל 1, תל אביב");
        set.GetProperty("version").GetString().Should().NotBe(version);
        set.GetProperty("displayName").GetString().Should().Be("סטודיו נשימה");
        (await RawAsync(client, HttpMethod.Patch, studioA, Customer("owner"), new { contact = Input(null, null, null, null) }, ifMatch: version))
            .StatusCode.Should().Be(HttpStatusCode.Conflict, "the If-Match version is stale");

        var asMember = await SendAsync(client, HttpMethod.Get, studioA, Customer("noga"));
        Contact(asMember).Should().Equal("+972502345678", "+972523456789", "hello@studio.example", "הרצל 1, תל אביב");

        // `"contact": null` leaves the contact as it is.
        var renamed = await SendAsync(client, HttpMethod.Patch, studioA, Customer("owner"), new { displayName = "סטודיו נשימה", contact = (object?)null });
        Contact(renamed).Should().Equal("+972502345678", "+972523456789", "hello@studio.example", "הרצל 1, תל אביב");

        // 5. Another studio never sees it: its own contact stays empty, and studio A is not its owner's to read.
        Contact(await SendAsync(client, HttpMethod.Get, studioB, Customer("other-owner"))).Should().Equal(null, null, null, null);
        (await RawAsync(client, HttpMethod.Get, studioA, Customer("other-owner"))).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await RawAsync(client, HttpMethod.Get, studioB, Customer("noga"))).StatusCode.Should().Be(HttpStatusCode.NotFound);

        // 6. The whole contact is replaced: a null field is cleared.
        var cleared = await SendAsync(client, HttpMethod.Patch, studioA, Customer("owner"), new { contact = Input("050-2345678", null, null, null) });
        Contact(cleared).Should().Equal("+972502345678", null, null, null);
        var none = await SendAsync(client, HttpMethod.Patch, studioA, Customer("owner"), new { contact = Input(null, null, null, null) });
        Contact(none).Should().Equal(null, null, null, null);

        // 7. The audit names the fields that changed, never their values: every string in each row's data, decoded.
        var audit = (await SendAsync(client, HttpMethod.Get, $"{studioA}/audit-events?limit=100", Customer("owner"))).GetProperty("items").EnumerateArray()
            .Where(e => e.GetProperty("action").GetString() == "organization.updated")
            .Select(e => e.GetProperty("data").Clone())
            .ToList();
        audit.Should().HaveCount(4);
        audit.Select(data => data.GetProperty("contactFields").EnumerateArray().Select(f => f.GetString()).ToArray()).Should().BeEquivalentTo(
            AuditedFields);
        audit.SelectMany(Strings).Should().NotContain(s =>
            s.Contains("+972502345678") || s.Contains("+972523456789") || s.Contains("hello@studio.example") || s.Contains("הרצל 1, תל אביב"));

        // 8. The table checks the lengths too.
        var tooLong = () => db.AsMasterAsync("UPDATE organizations.organizations SET contact_phone = $1", new string('1', 33));
        (await tooLong.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be(PostgresErrorCodes.CheckViolation);
    }

    private static object Input(string? phone, string? whatsapp, string? email, string? address) => new { phone, whatsapp, email, address };

    private static IEnumerable<string> Strings(JsonElement element) => element.ValueKind switch
    {
        JsonValueKind.String => [element.GetString()!],
        JsonValueKind.Object => element.EnumerateObject().SelectMany(p => Strings(p.Value).Append(p.Name)),
        JsonValueKind.Array => element.EnumerateArray().SelectMany(Strings),
        _ => []
    };

    private static string?[] Contact(JsonElement organization)
    {
        var contact = organization.GetProperty("contact");
        return ContactFields.Select(name => contact.GetProperty(name).ValueKind == JsonValueKind.Null ? null : contact.GetProperty(name).GetString()).ToArray();
    }

    private async Task ProblemAsync(HttpClient client, string studioPath, object contact, string code)
    {
        var response = await RawAsync(client, HttpMethod.Patch, studioPath, Customer("owner"), new { contact });
        var text = await response.Content.ReadAsStringAsync();
        response.StatusCode.Should().Be(HttpStatusCode.BadRequest, text);
        JsonSerializer.Deserialize<JsonElement>(text).GetProperty("code").GetString().Should().Be(code);
    }

    private async Task<string> StudioAsync(HttpClient client, string owner, string displayName)
    {
        await SendAsync(client, HttpMethod.Post, "/api/v1/session", Customer(owner));
        var studio = await SendAsync(client, HttpMethod.Post, "/api/v1/organizations", Customer(owner), new { displayName, slug = $"studio-{Guid.NewGuid():N}"[..20] }, HttpStatusCode.Created);
        return $"/api/v1/organizations/{studio.GetProperty("id").GetGuid()}";
    }

    private async Task JoinByInvitationAsync(HttpClient client, string studioPath, string owner, string subject, string role)
    {
        var invitation = await SendAsync(client, HttpMethod.Post, $"{studioPath}/invitations", Customer(owner), new { email = $"{subject}@example.com", role }, HttpStatusCode.Created);
        await SendAsync(client, HttpMethod.Post, "/api/v1/session", Customer(subject));
        await SendAsync(client, HttpMethod.Post, "/api/v1/invitations/accept", Customer(subject), new { token = invitation.GetProperty("link").GetString()!.Split('#')[^1] });
    }

    private WebApplicationFactory<Program> Factory(MigratedDatabase db)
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
                services.PostConfigure<CognitoOptions>(CognitoAuthentication.CustomerScheme, o => o.Issuer = CustomerIssuer);
                services.PostConfigure<JwtBearerOptions>(CognitoAuthentication.CustomerScheme, o =>
                {
                    o.Authority = null;
                    o.Configuration = new OpenIdConnectConfiguration { Issuer = CustomerIssuer };
                    o.Configuration.SigningKeys.Add(key);
                    o.TokenValidationParameters.ValidIssuer = CustomerIssuer;
                    o.TokenValidationParameters.IssuerSigningKey = key;
                });
                services.AddSingleton<ICognitoUserReader, FakeCognito>();
            });
        });
    }

    private string Customer(string subject)
    {
        var now = DateTime.UtcNow;
        return new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Issuer = CustomerIssuer,
            Subject = new ClaimsIdentity(
            [
                new Claim("sub", subject), new Claim("username", subject), new Claim("token_use", "access"),
                new Claim("client_id", "customer-client"),
                new Claim("auth_time", new DateTimeOffset(now.AddHours(-1)).ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture))
            ]),
            NotBefore = now.AddMinutes(-1),
            IssuedAt = now.AddMinutes(-1),
            Expires = now.AddMinutes(10),
            SigningCredentials = new SigningCredentials(new RsaSecurityKey(rsa) { KeyId = "test-key" }, SecurityAlgorithms.RsaSha256)
        });
    }

    private static async Task<HttpResponseMessage> RawAsync(HttpClient client, HttpMethod method, string path, string token, object? body = null, string? ifMatch = null)
    {
        using var request = new HttpRequestMessage(method, path);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (ifMatch is not null)
        {
            request.Headers.TryAddWithoutValidation("If-Match", ifMatch);
        }

        if (body is not null)
        {
            request.Content = JsonContent.Create(body, body.GetType());
        }

        return await client.SendAsync(request);
    }

    private static async Task<JsonElement> SendAsync(
        HttpClient client, HttpMethod method, string path, string token, object? body = null, HttpStatusCode expected = HttpStatusCode.OK, string? ifMatch = null)
    {
        var response = await RawAsync(client, method, path, token, body, ifMatch);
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
