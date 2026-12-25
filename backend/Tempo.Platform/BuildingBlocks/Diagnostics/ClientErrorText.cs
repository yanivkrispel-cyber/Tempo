using System.Text.RegularExpressions;

namespace Tempo.Platform.BuildingBlocks.Diagnostics;

/// <summary>
/// Takes out of an app's error text what a person or a sign-in could be known by (board #746 K3): email addresses,
/// phone and identity numbers, tokens, ids and query strings. The apps are asked not to send any of it; this is the
/// second line of defence. It cannot recognise a name, so an app never puts one in.
/// </summary>
public static partial class ClientErrorText
{
    /// <summary>The patterns are bounded and quick; a text that still takes this long is dropped whole.</summary>
    private const int TimeoutMilliseconds = 250;

    /// <summary>Scrubs the whole text first and cuts after, so the cut can't leave half an address behind.</summary>
    public static string ScrubAndCut(string text, int length)
    {
        var scrubbed = Scrub(text);
        if (scrubbed.Length <= length)
        {
            return scrubbed;
        }

        return char.IsHighSurrogate(scrubbed[length - 1]) ? scrubbed[..(length - 1)] : scrubbed[..length];
    }

    public static string Scrub(string text)
    {
        try
        {
            text = UrlQuery().Replace(text, "$1?[query]");
            text = PathQuery().Replace(text, "?[query]");
            text = Jwt().Replace(text, "[token]");
            text = Bearer().Replace(text, "$1[token]");
            text = NamedSecret().Replace(text, "$1[removed]");
            text = Email().Replace(text, "[email]");
            text = Id().Replace(text, "[id]");
            text = OpaqueToken().Replace(text, "[token]");
            text = Number().Replace(text, "[number]");
            return Address().Replace(text, "[address]");
        }
        catch (RegexMatchTimeoutException)
        {
            return "[dropped]";
        }
    }

    [GeneratedRegex("""(https?://(?>[^\s?#"'()<>]+))[?#][^\s"'()<>]*""", RegexOptions.IgnoreCase, TimeoutMilliseconds)]
    private static partial Regex UrlQuery();

    [GeneratedRegex("""\?[^\s"'()<>?=&\[\]]{1,64}=[^\s"'()<>]*""", RegexOptions.None, TimeoutMilliseconds)]
    private static partial Regex PathQuery();

    [GeneratedRegex(@"eyJ[\w-]{5,}(?:\.[\w-]*){0,4}", RegexOptions.None, TimeoutMilliseconds)]
    private static partial Regex Jwt();

    [GeneratedRegex("""\b(bearer\s{1,3})[^\s"',;\[\]]+""", RegexOptions.IgnoreCase, TimeoutMilliseconds)]
    private static partial Regex Bearer();

    [GeneratedRegex("""((?:token|password|passwd|secret|api[_-]?key)["']?\s{0,3}[:=]\s{0,3}["']?)[^\s"',;&()\[\]{}]+""", RegexOptions.IgnoreCase, TimeoutMilliseconds)]
    private static partial Regex NamedSecret();

    // The domain ends in letters, so `react@19.2.0` and Safari's `render@https://…` frames stay.
    [GeneratedRegex("""[^\s@"'<>()\[\]{},:;/=\\]{1,128}(?:@|%40)(?:[\p{L}\p{N}-]{1,63}\.){1,8}\p{L}{2,}""", RegexOptions.IgnoreCase, TimeoutMilliseconds)]
    private static partial Regex Email();

    [GeneratedRegex("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|(?<![0-9a-z])[0-9a-f]{24,}(?![0-9a-z])", RegexOptions.IgnoreCase, TimeoutMilliseconds)]
    private static partial Regex Id();

    // 32 or more characters with a digit and both cases; a script's own file name (`Page-Dk3f9a1b.js`) stays.
    [GeneratedRegex(@"(?<![\w-])(?=[\w-]*[0-9])(?=[\w-]*[A-Z])(?=[\w-]*[a-z])(?>[\w-]{32,})(?!\.m?js)", RegexOptions.None, TimeoutMilliseconds)]
    private static partial Regex OpaqueToken();

    // Phones: with a country code, or Israeli local with separators, a mobile also without its 0. Any other run of nine digits is an identity number,
    // a phone or a card just as well. A browser's version (`143.0.6778.135`) stays.
    [GeneratedRegex(@"\+(?:[-. ()]{0,2}[0-9]){8,15}|(?<![0-9.])0(?:[-. ]?[0-9]){8,9}(?![0-9])|(?<![0-9.:])5[0-9][- ][0-9]{3}[- ]?[0-9]{4}(?![0-9])|[0-9]{9,}", RegexOptions.None, TimeoutMilliseconds)]
    private static partial Regex Number();

    // An IPv4 address; a browser's version follows a slash and stays.
    [GeneratedRegex(@"(?<![0-9./])(?:[0-9]{1,3}\.){3}[0-9]{1,3}(?![0-9.])", RegexOptions.None, TimeoutMilliseconds)]
    private static partial Regex Address();
}
