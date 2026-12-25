/** The query and the table of client-errors-report.mjs (board #746, K3). */

/** Counts what `ClientErrorEndpoints` logs, per app, route and message. */
export const CLIENT_ERRORS_QUERY = `filter ispresent(App) and ispresent(Route) and ispresent(ErrorMessage)
| stats count(*) as reports, latest(Version) as version, max(@timestamp) as last by App, Route, ErrorMessage
| sort reports desc
| limit 100`;

/**
 * One table cell. The reports come from an anonymous route, so the text may be anybody's: a code span with no control
 * character, backtick or bare pipe can't break the table, colour a terminal or mention someone on GitHub.
 */
const code = (text) =>
  `\`${String(text ?? "")
    .replace(/\p{C}/gu, " ")
    .replaceAll("`", "'")
    .replaceAll("|", "\\|")}\``;

/** Insights answers `max(@timestamp)` as UTC text: `2026-12-25 13:00:51.909`. */
const minute = (utc) => `${String(utc).slice(0, 16)}Z`;

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** `rows` as Logs Insights returns them: each a list of `{ field, value }`. */
export function formatClientErrors(rows, hours) {
  if (rows.length === 0) return `No client errors in the last ${hours} hours.`;
  const errors = rows.map((row) => Object.fromEntries(row.map(({ field, value }) => [field, value])));
  const total = errors.reduce((sum, error) => sum + Number(error.reports), 0);
  return [
    `${plural(total, "report", "reports")} of ${plural(errors.length, "error", "different errors")} in the last ${hours} hours`,
    "",
    "| reports | app | route | message | build | last |",
    "|---:|---|---|---|---|---|",
    ...errors.map(
      (e) => `| ${Number(e.reports)} | ${e.App === "admin-web" ? "admin-web" : "client-web"} | ${code(e.Route)} | ${code(e.ErrorMessage)} | ${code(e.version)} | ${minute(e.last)} |`,
    ),
  ].join("\n");
}
