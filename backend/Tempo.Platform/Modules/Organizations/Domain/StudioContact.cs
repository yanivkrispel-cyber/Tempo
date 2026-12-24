using Tempo.Platform.BuildingBlocks.Errors;
using Tempo.Platform.Modules.People.Domain;

namespace Tempo.Platform.Modules.Organizations.Domain;

/// <summary>
/// How members reach the studio (docs/43 section 3, N-5). Phones (and WhatsApp) are stored in E.164 through the same
/// libphonenumber rules as people's contacts (Israel by default), the email as people's emails are, the address
/// trimmed and on one line; WhatsApp must be a mobile. A change replaces the whole contact: null clears a field, and an
/// empty or whitespace-only string is refused (400 `contact.&lt;field&gt;.invalid`).
/// </summary>
public sealed record StudioContact(string? Phone, string? Whatsapp, string? Email, string? Address)
{
    public const int AddressMaxLength = 200;

    public static StudioContact Empty { get; } = new(null, null, null, null);

    public bool IsEmpty => Phone is null && Whatsapp is null && Email is null && Address is null;

    /// <summary>The contact as stored, or a validation error on the first field at fault.</summary>
    public static StudioContact Valid(StudioContact input) =>
        new(
            ValidPhone(input.Phone, "phone"),
            ValidPhone(input.Whatsapp, "whatsapp"),
            ValidEmail(input.Email),
            ValidAddress(input.Address));

    /// <summary>The contract's names of the fields that differ from <paramref name="before"/>, in contract order.</summary>
    public IReadOnlyList<string> ChangedFields(StudioContact before)
    {
        var fields = new List<string>(4);
        if (Phone != before.Phone)
        {
            fields.Add("phone");
        }

        if (Whatsapp != before.Whatsapp)
        {
            fields.Add("whatsapp");
        }

        if (Email != before.Email)
        {
            fields.Add("email");
        }

        if (Address != before.Address)
        {
            fields.Add("address");
        }

        return fields;
    }

    private static string? ValidPhone(string? value, string field)
    {
        if (value is null)
        {
            return null;
        }

        string stored;
        try
        {
            stored = string.IsNullOrWhiteSpace(value) ? throw Invalid(field) : ContactValues.Phone(value);
        }
        catch (DomainRuleViolationException e) when (e.Code != Code(field))
        {
            throw Invalid(field);
        }

        // WhatsApp reaches a mobile; the studio's phone may be a landline.
        return field == "whatsapp" && !ContactValues.IsMobile(stored) ? throw Invalid(field) : stored;
    }

    private static string? ValidEmail(string? value)
    {
        if (value is null)
        {
            return null;
        }

        try
        {
            return string.IsNullOrWhiteSpace(value) ? throw Invalid("email") : ContactValues.Email(value);
        }
        catch (DomainRuleViolationException e) when (e.Code != Code("email"))
        {
            throw Invalid("email");
        }
    }

    private static string? ValidAddress(string? value)
    {
        if (value is null)
        {
            return null;
        }

        var trimmed = value.Trim();
        return trimmed.Length is > 0 and <= AddressMaxLength && !trimmed.Any(IsRefused) ? trimmed : throw Invalid("address");
    }

    // One line: no control characters, and no bidi embeddings, overrides or isolates (U+202A to U+202E, U+2066 to
    // U+2069) that could reorder what members see.
    private static bool IsRefused(char c) => char.IsControl(c) || c is (>= '\u202A' and <= '\u202E') or (>= '\u2066' and <= '\u2069');

    private static string Code(string field) => $"contact.{field}.invalid";

    private static DomainRuleViolationException Invalid(string field) =>
        new(ViolationKind.Validation, Code(field), field switch
        {
            "phone" => "That phone number is not valid.",
            "whatsapp" => "That WhatsApp number is not valid.",
            "email" => "That email address is not valid.",
            _ => $"Use 1 to {AddressMaxLength} characters."
        }, $"contact.{field}");
}
