using FluentAssertions;
using Tempo.Platform.BuildingBlocks.Errors;
using Tempo.Platform.Modules.Organizations.Domain;
using Xunit;

namespace Tempo.UnitTests.Organizations;

/// <summary>
/// The studio's contact (docs/43 section 3, N-5): phones in E.164 through libphonenumber with Israel as the default
/// region, the email as people's contacts store it, the address trimmed to at most 200 characters; null clears a
/// field and an empty or whitespace-only string is refused. Fictional values only.
/// </summary>
public sealed class StudioContactTests
{
    [Fact]
    public void Valid_NormalisesEveryField()
    {
        var contact = StudioContact.Valid(new StudioContact("050-2345678", "+972 52 345 6789", "  Hello@Studio.Example ", "  הרצל 1, תל אביב  "));

        contact.Should().Be(new StudioContact("+972502345678", "+972523456789", "hello@studio.example", "הרצל 1, תל אביב"));
    }

    [Fact]
    public void Valid_KeepsAHebrewAddressOf200Characters()
    {
        var address = new string('א', 200);

        StudioContact.Valid(new StudioContact(null, null, null, address)).Address.Should().Be(address);
    }

    [Fact]
    public void Valid_ANullField_IsCleared()
    {
        var contact = StudioContact.Valid(new StudioContact(null, null, null, null));

        contact.Should().Be(StudioContact.Empty);
        contact.IsEmpty.Should().BeTrue();
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public void Valid_AnEmptyOrWhitespaceString_IsRefused_NotAClear(string empty)
    {
        Code(new StudioContact(empty, null, null, null)).Should().Be("contact.phone.invalid");
        Code(new StudioContact(null, empty, null, null)).Should().Be("contact.whatsapp.invalid");
        Code(new StudioContact(null, null, empty, null)).Should().Be("contact.email.invalid");
        Code(new StudioContact(null, null, null, empty)).Should().Be("contact.address.invalid");
    }

    [Theory]
    [InlineData("050-12", null, null, null, "contact.phone.invalid", "contact.phone")]
    [InlineData("not a phone", null, null, null, "contact.phone.invalid", "contact.phone")]
    [InlineData(null, "12", null, null, "contact.whatsapp.invalid", "contact.whatsapp")]
    [InlineData(null, null, "noa@", null, "contact.email.invalid", "contact.email")]
    [InlineData(null, null, "Studio <hello@studio.example>", null, "contact.email.invalid", "contact.email")]
    public void Valid_RefusesAnInvalidField(string? phone, string? whatsapp, string? email, string? address, string code, string field)
    {
        var act = () => StudioContact.Valid(new StudioContact(phone, whatsapp, email, address));

        var error = act.Should().Throw<DomainRuleViolationException>().Which;
        error.Kind.Should().Be(ViolationKind.Validation);
        error.Code.Should().Be(code);
        error.Field.Should().Be(field);
    }

    [Fact]
    public void Whatsapp_MustBeAMobile_WhileThePhoneMayBeALandline()
    {
        var landline = () => StudioContact.Valid(new StudioContact(null, "03-1234567", null, null));

        landline.Should().Throw<DomainRuleViolationException>().Which.Code.Should().Be("contact.whatsapp.invalid");
        StudioContact.Valid(new StudioContact(null, "050-2345678", null, null)).Whatsapp.Should().Be("+972502345678");
        StudioContact.Valid(new StudioContact("03-1234567", null, null, null)).Phone.Should().Be("+97231234567");
    }

    [Theory]
    [InlineData("הרצל 1\nתל אביב")] // a control character: the address is one line
    [InlineData("הרצל 1\tתל אביב")]
    [InlineData("הרצל 1\u202Eתל אביב")] // RIGHT-TO-LEFT OVERRIDE, U+202A to U+202E
    [InlineData("הרצל 1\u2067תל אביב")] // RIGHT-TO-LEFT ISOLATE, U+2066 to U+2069
    public void Valid_RefusesControlAndBidiCharactersInTheAddress(string address)
    {
        var act = () => StudioContact.Valid(new StudioContact(null, null, null, address));

        act.Should().Throw<DomainRuleViolationException>().Which.Code.Should().Be("contact.address.invalid");
    }

    [Fact]
    public void Valid_RefusesAnAddressOver200Characters()
    {
        var act = () => StudioContact.Valid(new StudioContact(null, null, null, new string('א', 201)));

        act.Should().Throw<DomainRuleViolationException>().Which.Code.Should().Be("contact.address.invalid");
    }

    [Fact]
    public void ChangedFields_NamesTheFieldsThatDiffer_InContractOrder()
    {
        var before = new StudioContact("+972502345678", null, "hello@studio.example", "הרצל 1");
        var after = new StudioContact("+972502345678", "+972523456789", null, "הרצל 2");

        after.ChangedFields(before).Should().Equal("whatsapp", "email", "address");
        after.ChangedFields(after).Should().BeEmpty();
    }

    private static string Code(StudioContact input)
    {
        var act = () => StudioContact.Valid(input);
        return act.Should().Throw<DomainRuleViolationException>().Which.Code;
    }
}
