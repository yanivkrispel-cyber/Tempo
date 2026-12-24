using System.Text;
using FluentAssertions;
using Tempo.Platform.Modules.PlatformAdmin.Export;
using Xunit;

namespace Tempo.UnitTests.PlatformAdmin;

/// <summary>
/// The one writer every cell of the whole-studio export goes through (docs/41 section 4, docs/43 section 4): UTF-8 with
/// a BOM, RFC 4180 quoting, and a leading `'` on a text cell that a spreadsheet would read as a formula (docs/34
/// section 6). Numbers and dates come from typed values and are never escaped. Fictional values only.
/// </summary>
public sealed class CsvWriterTests
{
    [Theory]
    [InlineData("=SUM(A1:A2)", "'=SUM(A1:A2)")]
    [InlineData("+972501234567", "'+972501234567")]
    [InlineData("-5", "'-5")]
    [InlineData("@cmd", "'@cmd")]
    [InlineData("\tindent", "'\tindent")]
    [InlineData("=HYPERLINK(\"http://example.com\")", "\"'=HYPERLINK(\"\"http://example.com\"\")\"")]
    public void ATextCell_ThatStartsLikeAFormula_GetsALeadingQuote(string value, string expected) =>
        CsvWriter.Cell(value).Should().Be(expected);

    [Fact]
    public void ATextCell_ThatStartsWithACarriageReturn_IsEscapedAndQuoted() =>
        CsvWriter.Cell("\rline").Should().Be("\"'\rline\"");

    [Theory]
    [InlineData("a=b", "a=b")]
    [InlineData("x-ray", "x-ray")]
    [InlineData("name@example.com", "name@example.com")]
    [InlineData(" =not first", " =not first")]
    public void ASignInsideTheText_IsLeftAlone(string value, string expected) =>
        CsvWriter.Cell(value).Should().Be(expected);

    [Theory]
    [InlineData("כהן, דנה", "\"כהן, דנה\"")]
    [InlineData("הסטודיו \"נשימה\"", "\"הסטודיו \"\"נשימה\"\"\"")]
    [InlineData("שורה ראשונה\nשורה שנייה", "\"שורה ראשונה\nשורה שנייה\"")]
    [InlineData("first\r\nsecond", "\"first\r\nsecond\"")]
    [InlineData("\"", "\"\"\"\"")]
    public void Commas_Quotes_AndLineBreaks_AreQuotedAsRfc4180Says(string value, string expected) =>
        CsvWriter.Cell(value).Should().Be(expected);

    [Fact]
    public void HebrewWithoutSpecialCharacters_IsWrittenAsIs() =>
        CsvWriter.Cell("דנה לוי").Should().Be("דנה לוי");

    [Fact]
    public void Null_IsAnEmptyCell()
    {
        CsvWriter.Cell(null).Should().BeEmpty();
        CsvWriter.Cell(string.Empty).Should().BeEmpty();
    }

    [Fact]
    public void TypedNumbers_AreNeverEscaped_EvenWhenNegative()
    {
        CsvWriter.Cell(-5).Should().Be("-5");
        CsvWriter.Cell(-12L).Should().Be("-12");
        CsvWriter.Cell(-1.5m).Should().Be("-1.5");
        CsvWriter.Cell(120.00m).Should().Be("120.00");
        CsvWriter.Cell(0).Should().Be("0");
    }

    [Fact]
    public void TypedDates_AndTimes_AreIso8601_AndNeverEscaped()
    {
        CsvWriter.Cell(new DateOnly(2026, 12, 24)).Should().Be("2026-12-24");
        CsvWriter.Cell(new DateTimeOffset(2026, 12, 24, 9, 5, 0, TimeSpan.FromHours(2))).Should().Be("2026-12-24T09:05:00+02:00");
        CsvWriter.Cell(new DateTimeOffset(2026, 7, 1, 18, 0, 0, TimeSpan.FromHours(-3))).Should().Be("2026-07-01T18:00:00-03:00");
        CsvWriter.Cell(new TimeOnly(7, 30)).Should().Be("07:30");
    }

    [Fact]
    public void Booleans_AreTrueOrFalse()
    {
        CsvWriter.Cell(true).Should().Be("true");
        CsvWriter.Cell(false).Should().Be("false");
    }

    [Fact]
    public void TheFile_IsUtf8WithABom_CrLfLines_AndTheHeaderFirst()
    {
        var csv = new CsvWriter("row_id", "name", "balance");
        csv.Row("P1", "=כהן, דנה", -2);
        csv.Row("P2", null, 3);

        var bytes = csv.ToBytes();

        bytes.Take(3).Should().Equal(0xEF, 0xBB, 0xBF);
        Encoding.UTF8.GetString(bytes, 3, bytes.Length - 3).Should().Be(
            "row_id,name,balance\r\n" +
            "P1,\"'=כהן, דנה\",-2\r\n" +
            "P2,,3\r\n");
        csv.Count.Should().Be(2);
    }

    [Fact]
    public void ARow_WithTheWrongNumberOfCells_IsRefused()
    {
        var csv = new CsvWriter("a", "b");

        var write = () => csv.Row("only one");

        write.Should().Throw<ArgumentException>();
    }
}
