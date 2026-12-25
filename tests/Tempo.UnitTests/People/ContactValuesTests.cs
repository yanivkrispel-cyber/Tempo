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

    // The library knows the ranges allocated when it was published and refuses the rest: every 057, half of 058, parts of
    // 055, 050-1 (board #746, #768's review). A member's real number in a new range must get in, so the shape decides.
    [Theory]
    [InlineData("050-1234567", "+972501234567")]
    [InlineData("051-2345678", "+972512345678")]
    [InlineData("052-1234567", "+972521234567")]
    [InlineData("053-2345678", "+972532345678")]
    [InlineData("054-0234567", "+972540234567")]
    [InlineData("055-1234567", "+972551234567")]
    [InlineData("056-2345678", "+972562345678")]
    [InlineData("057-2345678", "+972572345678")]
    [InlineData("058-9234567", "+972589234567")]
    [InlineData("059-1234567", "+972591234567")]
    [InlineData("+972 57 234 5678", "+972572345678")]
    [InlineData("972572345678", "+972572345678")]
    [InlineData("572345678", "+972572345678")]
    public void Phone_TakesEveryIsraeliMobileByItsShape(string input, string expected)
    {
        ContactValues.Phone(input).Should().Be(expected);
        ContactValues.IsMobile(expected).Should().BeTrue();
    }

    [Theory]
    [InlineData("057-234567")]
    [InlineData("057-23456789")]
    [InlineData("12")]
    [InlineData("050-12")]
    [InlineData("not a phone")]
    // Excel shortened these: the digits are gone, so no number may come out of them.
    [InlineData("5.02E+08")]
    [InlineData("9.72502E+11")]
    [InlineData("9.725023456E+11")]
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
