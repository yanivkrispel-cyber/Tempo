using FluentAssertions;
using Tempo.Platform.BuildingBlocks.Errors;
using Tempo.Platform.Modules.People.Domain;
using Xunit;

namespace Tempo.UnitTests.People;

/// <summary>Contact values as stored (docs/27 section 4.2): phones in E.164 with Israel as the default region, emails lowercased.</summary>
public sealed class ContactValuesTests
{
    [Theory]
    [InlineData("050-2345678", "+972502345678")]
    [InlineData("0502345678", "+972502345678")]
    [InlineData("+972 50 234 5678", "+972502345678")]
    [InlineData("972502345678", "+972502345678")]
    [InlineData("03-1234567", "+97231234567")]
    [InlineData("+1 415 555 2671", "+14155552671")]
    // A phone column that Excel read as numbers lost its leading zero (board #746, O2-1).
    [InlineData("502345678", "+972502345678")]
    [InlineData("00972502345678", "+972502345678")]
    [InlineData("050.234.5678", "+972502345678")]
    [InlineData("\u202a+972 50-234-5678\u202c", "+972502345678")]
    public void Phone_IsStoredInE164(string input, string expected) =>
        ContactValues.Phone(input).Should().Be(expected);

    [Theory]
    [InlineData("12")]
    [InlineData("050-12")]
    [InlineData("not a phone")]
    // Excel shortened these: the digits are gone, so no number may come out of them.
    [InlineData("5.02E+08")]
    [InlineData("9.72502E+11")]
    public void Phone_RejectsWhatIsNotANumber(string input)
    {
        var parse = () => ContactValues.Phone(input);

        parse.Should().Throw<DomainRuleViolationException>().Which.Code.Should().Be("contact_point.invalid_phone");
    }

    // Text copied from a chat or a contact card carries hidden direction marks. Stored, they would hide a duplicate and
    // break the address.
    [Theory]
    [InlineData("  Noa.Levi@Example.COM ")]
    [InlineData("\u200eNoa.Levi@Example.COM")]
    [InlineData("\u202anoa.levi@example.com\u202c\u200f")]
    [InlineData("\u2068 noa.levi@example.com \u2069")]
    public void Email_IsStoredClean(string input) =>
        ContactValues.Email(input).Should().Be("noa.levi@example.com");

    [Theory]
    [InlineData("noa")]
    [InlineData("noa@")]
    [InlineData("Noa Levi <noa@example.com>")]
    public void Email_RejectsWhatIsNotAnAddress(string input)
    {
        var parse = () => ContactValues.Email(input);

        parse.Should().Throw<DomainRuleViolationException>().Which.Code.Should().Be("contact_point.invalid_email");
    }
}
