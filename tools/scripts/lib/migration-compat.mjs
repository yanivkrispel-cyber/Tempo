/**
 * Finds what makes a migration unsafe to roll back over (board #746 K4, docs/runbooks/rollback.md). Migrations only go
 * forward, so after a revert the old code runs on the new schema: it must find every table and column it reads, and
 * its inserts must still pass. A reading of the text, not of the database: the runbook lists what it does not see.
 */

/**
 * Comments, quoted strings and function bodies (`AS $$ ... $$`) as spaces, so positions and lines stay. A `DO` block's
 * body stays, because it runs with the migration. `$app_role$` is a variable of ours, not a quote.
 */
function blank(sql) {
  const hidden = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|\bAS\s+\$(\w*)\$[\s\S]*?\$\1\$/gi;
  return sql.replace(hidden, (text) => text.replace(/[^\n]/g, " "));
}

/** The pieces between top-level commas, each with its offset. */
function actions(text) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")") depth -= 1;
    else if (i === text.length || (text[i] === "," && depth === 0)) {
      parts.push({ text: text.slice(start, i), offset: start });
      start = i + 1;
    }
  }
  return parts;
}

/** Without what stands in brackets, so a CHECK's own `IS NOT NULL` is not the column's. */
function outsideBrackets(text) {
  let depth = 0;
  return [...text].filter((c) => (c === "(" ? depth++ === 0 : c === ")" ? --depth === 0 : depth === 0)).join("");
}

function ruleOf(action) {
  const text = outsideBrackets(action);
  if (/^\s*RENAME\b/i.test(text)) return "RENAME";
  if (/^\s*DROP\s+(?!CONSTRAINT\b)/i.test(text)) return "DROP COLUMN";
  // The column's name comes first, and it may be `type`.
  const altered = /^\s*ALTER\s+(?:COLUMN\s+)?(?!COLUMN\s)\S+\s+(.*)/is.exec(text)?.[1] ?? "";
  if (/^(SET\s+DATA\s+)?TYPE\b/i.test(altered)) return "ALTER TYPE";
  if (/^SET\s+NOT\s+NULL\b/i.test(altered)) return "SET NOT NULL";
  if (/^\s*ADD\s+(?!CONSTRAINT\b|CHECK\b|FOREIGN\b|UNIQUE\b|PRIMARY\b|EXCLUDE\b)/i.test(text)) {
    const required = /\b(NOT\s+NULL|PRIMARY\s+KEY)\b/i.test(text);
    if (required && !/\b(DEFAULT|GENERATED)\b/i.test(text)) return "NOT NULL without a default";
  }
  return null;
}

/** The `-- compat: <reason>` on a line of its own above the statement that starts after `start`; null when none. */
function reasonAbove(source, start, statement) {
  const above = source.slice(start, start + Math.max(statement.search(/\S/), 0));
  // What follows a `;` on the same line belongs to the statement before it.
  const lines = above.split("\n").slice(start === 0 ? 0 : 1);
  return lines.map((line) => /^\s*--\s*compat:\s*(\S.{9,})$/i.exec(line)?.[1].trim()).find(Boolean) ?? null;
}

/** Every finding of a script: its rule, its line, and the reason written above its statement, if any. */
export function compatFindings(sql) {
  const source = sql.replace(/\r\n/g, "\n");
  const code = blank(source);
  const findings = [];
  let start = 0;
  for (const statement of code.split(";")) {
    const reason = reasonAbove(source, start, statement);
    const add = (rule, offset, text) => {
      const at = start + offset + text.search(/\S/);
      findings.push({ rule, line: source.slice(0, at).split("\n").length, reason });
    };
    const dropped = /\bDROP\s+TABLE\b/i.exec(statement);
    if (dropped) add("DROP TABLE", dropped.index, dropped[0]);
    const altered = /\bALTER\s+(TABLE|TYPE|SCHEMA|VIEW)\s+(IF\s+EXISTS\s+)?(ONLY\s+)?[\w".$]+\s/i.exec(statement);
    if (altered) {
      const from = altered.index + altered[0].length;
      for (const { text, offset } of actions(statement.slice(from))) {
        const rule = ruleOf(text);
        if (rule) add(rule, from + offset, text);
      }
    }
    start += statement.length + 1;
  }
  return findings;
}

export const unjustified = (sql) => compatFindings(sql).filter((finding) => finding.reason === null);
