using System.Globalization;
using System.Text;

namespace Tempo.Platform.Modules.PlatformAdmin.Export;

/// <summary>
/// The one writer every cell of the whole-studio export goes through (docs/41 section 4, docs/43 section 4).
///
/// - UTF-8 with a BOM, so Excel shows Hebrew; records end with CRLF (RFC 4180).
/// - A text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`, so a spreadsheet
///   never runs it as a formula (docs/34 section 6 stores such values as typed).
/// - A cell with a comma, a quote, a CR or a LF is quoted, and a quote inside is doubled.
/// - Numbers, dates, times and booleans are written from typed values in the invariant culture and never escaped, so a
///   real negative balance stays a number.
/// </summary>
public sealed class CsvWriter
{
    private static readonly byte[] Bom = [0xEF, 0xBB, 0xBF];

    private readonly int width;
    private readonly StringBuilder text = new();

    public CsvWriter(params string[] header)
    {
        ArgumentOutOfRangeException.ThrowIfZero(header.Length);
        width = header.Length;
        Append(header);
    }

    /// <summary>Data rows written so far, without the header.</summary>
    public int Count { get; private set; }

    public void Row(params object?[] values)
    {
        if (values.Length != width)
        {
            throw new ArgumentException($"A row needs {width} cells, not {values.Length}.", nameof(values));
        }

        Append(values);
        Count++;
    }

    public byte[] ToBytes()
    {
        var body = Encoding.UTF8.GetBytes(text.ToString());
        var bytes = new byte[Bom.Length + body.Length];
        Bom.CopyTo(bytes, 0);
        body.CopyTo(bytes, Bom.Length);
        return bytes;
    }

    /// <summary>One cell as written: text escaped and quoted, typed values as they are.</summary>
    public static string Cell(object? value) =>
        value switch
        {
            null => string.Empty,
            string s => Text(s),
            bool b => b ? "true" : "false",
            int i => i.ToString(CultureInfo.InvariantCulture),
            long l => l.ToString(CultureInfo.InvariantCulture),
            decimal d => d.ToString(CultureInfo.InvariantCulture),
            DateOnly d => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            TimeOnly t => t.ToString("HH:mm", CultureInfo.InvariantCulture),
            DateTimeOffset t => t.ToString("yyyy-MM-dd'T'HH:mm:sszzz", CultureInfo.InvariantCulture),
            _ => throw new ArgumentException($"No CSV form for {value.GetType().Name}; convert it to a typed value or text first.", nameof(value))
        };

    private static string Text(string value)
    {
        if (value.Length == 0)
        {
            return string.Empty;
        }

        if (value[0] is '=' or '+' or '-' or '@' or '\t' or '\r')
        {
            value = "'" + value;
        }

        return value.AsSpan().IndexOfAny(",\"\r\n") >= 0
            ? "\"" + value.Replace("\"", "\"\"", StringComparison.Ordinal) + "\""
            : value;
    }

    private void Append(IEnumerable<object?> values)
    {
        var first = true;
        foreach (var value in values)
        {
            if (!first)
            {
                text.Append(',');
            }

            text.Append(Cell(value));
            first = false;
        }

        text.Append("\r\n");
    }
}
