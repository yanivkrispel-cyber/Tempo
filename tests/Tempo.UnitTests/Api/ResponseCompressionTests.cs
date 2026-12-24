using System.IO.Compression;
using System.Net.Http.Headers;
using System.Text.Json;
using FluentAssertions;
using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

namespace Tempo.UnitTests.Api;

/// <summary>
/// #683 (board #708 K4): JSON answers are gzipped when the caller accepts it. A member's past bookings page was 24.8 KB
/// uncompressed on dev, more than TCP's first flight, so a phone paid one more round trip for it. Only gzip: the Lambda
/// adapter sends a gzip body base64-encoded through API Gateway, and the browsers all take it.
/// </summary>
[Collection(ApiHostGroup.Name)]
public sealed class ResponseCompressionTests(WebApplicationFactory<Program> factory) : IClassFixture<WebApplicationFactory<Program>>
{
    private const string Contract = "/openapi/v1.json";

    [Fact]
    public async Task AJsonAnswer_IsGzipped_WhenTheCallerAcceptsGzip()
    {
        var plain = await factory.CreateClient().GetAsync(Contract);
        var plainBytes = await plain.Content.ReadAsByteArrayAsync();

        using var request = new HttpRequestMessage(HttpMethod.Get, Contract);
        request.Headers.AcceptEncoding.Add(new StringWithQualityHeaderValue("gzip"));
        request.Headers.AcceptEncoding.Add(new StringWithQualityHeaderValue("br"));
        var response = await factory.CreateClient().SendAsync(request);

        response.Content.Headers.ContentEncoding.Should().Equal("gzip");
        var compressed = await response.Content.ReadAsByteArrayAsync();
        compressed.Length.Should().BeLessThan(plainBytes.Length / 2);
        await using var unzip = new GZipStream(new MemoryStream(compressed), CompressionMode.Decompress);
        using var unzipped = new MemoryStream();
        await unzip.CopyToAsync(unzipped);
        unzipped.ToArray().Should().Equal(plainBytes);
        JsonDocument.Parse(unzipped.ToArray()).RootElement.ValueKind.Should().Be(JsonValueKind.Object);
    }

    [Fact]
    public async Task AnAnswer_IsNotCompressed_WhenTheCallerDoesNotAskForIt()
    {
        var response = await factory.CreateClient().GetAsync(Contract);

        response.Content.Headers.ContentEncoding.Should().BeEmpty();
        JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync()).RootElement.ValueKind.Should().Be(JsonValueKind.Object);
    }

    [Fact]
    public async Task Brotli_IsNotOffered_SoOnlyEncodingsTheLambdaAdapterBase64sGoOut()
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, Contract);
        request.Headers.AcceptEncoding.Add(new StringWithQualityHeaderValue("br"));
        var response = await factory.CreateClient().SendAsync(request);

        response.Content.Headers.ContentEncoding.Should().BeEmpty();
    }
}
