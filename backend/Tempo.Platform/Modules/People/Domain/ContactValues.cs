using System.Globalization;
using System.Net.Mail;
using PhoneNumbers;
using Tempo.Platform.BuildingBlocks.Errors;

namespace Tempo.Platform.Modules.People.Domain;

/// <summary>
/// How contact values are stored (docs/27 section 4.2): emails lowercased,
/// phones in E.164. Israeli local input (`050-1234567`, `03-1234567`) is read
/// with Israel as the default region; a number with a country code keeps it.
/// An Israeli mobile is judged by its shape, 05 and eight more digits: the library knows only the ranges allocated
/// when it was published, and would refuse a member's real number in a newer one.
/// </summary>
public static class ContactValues
{
    private static readonly PhoneNumberUtil Phones = PhoneNumberUtil.GetInstance();

    public static string Phone(string input)
    {
        try
        {
            var number = Phones.Parse(input.Trim(), "IL");
            if (Phones.IsValidNumber(number) || IsIsraeliMobile(number))
            {
                return Phones.Format(number, PhoneNumberFormat.E164);
            }
        }
        catch (NumberParseException)
        {
            // Falls through to the same answer as a number that parses but is not valid.
        }

        throw new DomainRuleViolationException(ViolationKind.Validation, "contact_point.invalid_phone", "That phone number is not valid.", "phone");
    }

    /// <summary>A stored (E.164) number that libphonenumber types as a mobile, or as one that may be (WhatsApp, docs/43).</summary>
    public static bool IsMobile(string e164)
    {
        var number = Phones.Parse(e164, null);
        return IsIsraeliMobile(number) || Phones.GetNumberType(number) is PhoneNumberType.MOBILE or PhoneNumberType.FIXED_LINE_OR_MOBILE;
    }

    private static bool IsIsraeliMobile(PhoneNumber number) =>
        number is { CountryCode: 972, NationalNumber: >= 500_000_000 and <= 599_999_999 };

    public static string Email(string input)
    {
        // Hidden direction marks come with text copied from a chat or a contact card, and MailAddress accepts them.
        var value = string.Concat(input.Where(c => char.GetUnicodeCategory(c) != UnicodeCategory.Format)).Trim().ToLowerInvariant();
        if (value.Length is < 3 or > 254 || !MailAddress.TryCreate(value, out var parsed) || parsed.Address != value)
        {
            throw new DomainRuleViolationException(ViolationKind.Validation, "contact_point.invalid_email", "That email address is not valid.", "email");
        }

        return value;
    }

    public static string Normalize(string type, string value) => type switch
    {
        "phone" => Phone(value),
        "email" => Email(value),
        _ => throw new DomainRuleViolationException(ViolationKind.Validation, "contact_point.invalid_type", "A contact is an email or a phone.", "type")
    };
}
