using System.Diagnostics;
using FluentAssertions;
using Tempo.Platform.BuildingBlocks.Diagnostics;
using Xunit;

namespace Tempo.UnitTests.BuildingBlocks;

/// <summary>What <see cref="ClientErrorText.Scrub"/> takes out of an app's error text, and what it must leave readable.</summary>
public sealed class ClientErrorTextTests
{
    [Theory]
    [InlineData("no account for noga.levi+yoga@mail.example.com here", "no account for [email] here")]
    [InlineData("GET /people/noga%40example.com failed", "GET /people/[email] failed")]
    [InlineData("{\"email\":\"noga@example.com\"}", "{\"email\":\"[email]\"}")]
    [InlineData("נגה@example.com", "[email]")]
    [InlineData("call 050-1234567 or 03 123 4567", "call [number] or [number]")]
    [InlineData("call +972 50-123-4567", "call [number]")]
    [InlineData("call 972501234567", "call [number]")]
    [InlineData("call 50-123-4567 or 52 1234567", "call [number] or [number]")]
    [InlineData("blocked for 203.0.113.9, try later", "blocked for [address], try later")]
    [InlineData("id 123456782 is taken", "id [number] is taken")]
    [InlineData("Authorization: Bearer abc.def-123", "Authorization: Bearer [token]")]
    [InlineData("password=Correct-Horse-9 was refused", "password=[removed] was refused")]
    [InlineData("{\"refreshToken\":\"abc123\"}", "{\"refreshToken\":\"[removed]\"}")]
    [InlineData("person 0197a5c2-7b1e-7c4d-9a55-0d6f1c2b3a4e not found", "person [id] not found")]
    [InlineData("session AYABeKx9dQ2mZ1vR8sLw4TnH7cPfJ0bYgE3u expired", "session [token] expired")]
    [InlineData("at https://app.example.com/join?invite=q7#x (1)", "at https://app.example.com/join?[query] (1)")]
    [InlineData("at /auth/callback?code=q7&state=1", "at /auth/callback?[query]")]
    public void TakesOut(string text, string expected) => ClientErrorText.Scrub(text).Should().Be(expected);

    [Theory]
    [InlineData("TypeError: Cannot read properties of undefined (reading 'startsAt')")]
    [InlineData("SyntaxError: Unexpected token '<', \"<!doctype \"... is not valid JSON")]
    [InlineData("    at BookingSheet (https://app.example.com/assets/BookingSheet-Dk3f9a1b.js:12:34567)")]
    [InlineData("BookingSheet@https://app.example.com/assets/BookingSheet-Dk3f9a1b.js:12:34567")]
    [InlineData("node_modules/.pnpm/react-dom@19.2.0_react@19.2.0/node_modules/react-dom/cjs/react-dom-client.production.js:1:1")]
    [InlineData("Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.6778.135 Mobile Safari/537.36")]
    [InlineData("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0")]
    [InlineData("409 booking.already_exists")]
    [InlineData("Minified React error #418; visit https://react.dev/errors/418 for the full message")]
    [InlineData("הטעינה נכשלה")]
    public void Leaves(string text) => ClientErrorText.Scrub(text).Should().Be(text);

    [Theory]
    [InlineData("a")]
    [InlineData("1")]
    [InlineData("0 ")]
    [InlineData("a.")]
    [InlineData("a@")]
    [InlineData("%40")]
    [InlineData("?a")]
    [InlineData("eyJ")]
    [InlineData("password ")]
    public void AWholeBodyOfOnePattern_IsQuick(string piece)
    {
        var text = string.Concat(Enumerable.Repeat(piece, 8_192 / piece.Length));
        _ = ClientErrorText.Scrub("warm up");
        var watch = Stopwatch.StartNew();

        _ = ClientErrorText.Scrub(text);

        watch.Elapsed.Should().BeLessThan(TimeSpan.FromMilliseconds(500));
    }
}
