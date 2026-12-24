export type LegalBlock =
  | { kind: "paragraph"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "table"; head: string[]; rows: string[][] };

export interface LegalSection {
  title: string;
  /** Text with `**bold**` and `` `Latin name` `` marks, which <LegalText> renders. */
  blocks: LegalBlock[];
}

/** A blank of the drafts (or a phrase that holds some) and its text; null leaves its paragraph, item or row out. */
export type Fills = Record<string, string | null>;

const blank = /\[[^\]]+\]/;

/**
 * Reads a text of docs/legal for the apps: the numbered sections, without what is written for the lawyer (the title,
 * the preface before the first section, and every `>` quote). A blank with no fill throws: it must not reach a screen.
 */
export function parseLegal(markdown: string, fills: Fills): LegalSection[] {
  const keys = Object.keys(fills).sort((a, b) => b.length - a.length);
  const fill = (text: string): string | null => {
    let filled = text;
    for (const key of keys) {
      const value = fills[key];
      if (value === undefined || !filled.includes(key)) continue;
      if (value === null) return null;
      filled = filled.replaceAll(key, value);
    }
    const left = blank.exec(filled);
    if (left) throw new Error(`docs/legal has a blank with no text for the apps: ${left[0]}`);
    return filled;
  };

  const sections: { title: string; blocks: LegalBlock[] }[] = [];
  for (const { title, groups } of rawSections(markdown)) {
    const blocks = groups.flatMap((lines): LegalBlock[] => {
      const first = lines[0] ?? "";
      if (first.startsWith("|")) {
        const [head, ...rows] = lines.filter((line) => !/^\|[\s:|-]+\|$/.test(line)).map(cellsOf);
        const kept = rows.flatMap((row) => {
          const cells = row.map(fill);
          return cells.some((cell) => cell === null) ? [] : [cells as string[]];
        });
        return head && kept.length > 0 ? [{ kind: "table", head, rows: kept }] : [];
      }
      if (first.startsWith("- ")) {
        const items = joinItems(lines).flatMap((item) => fill(item) ?? []);
        return items.length > 0 ? [{ kind: "list", items }] : [];
      }
      const text = fill(lines.join(" "));
      return text ? [{ kind: "paragraph", text }] : [];
    });
    sections.push({ title, blocks });
  }
  return sections;
}

/** The fills that no blank of these drafts uses. */
export function unusedFills(markdowns: string[], fills: Fills): string[] {
  const text = markdowns
    .flatMap((markdown) => rawSections(markdown).flatMap(({ groups }) => groups.map((lines) => lines.join(" "))))
    .join("\n");
  return Object.keys(fills).filter((key) => !text.includes(key));
}

/** Each `## ` section with its blocks: neighbouring lines, trimmed, split by empty lines, quotes and block kinds. */
function rawSections(markdown: string): { title: string; groups: string[][] }[] {
  const sections: { title: string; groups: string[][] }[] = [];
  let open = false;
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("## ")) {
      sections.push({ title: line.slice(3), groups: [] });
      open = false;
      continue;
    }
    const groups = sections.at(-1)?.groups;
    if (!groups || line === "" || line === "---" || line.startsWith(">")) {
      open = false;
      continue;
    }
    const group = groups.at(-1);
    const startsList = line.startsWith("- ") && !group?.[0]?.startsWith("- ");
    if (open && group && !startsList) group.push(line);
    else groups.push([line]);
    open = true;
  }
  return sections;
}

const cellsOf = (line: string) =>
  line
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());

/** A list line that does not start with `- ` continues the item above it. */
function joinItems(lines: string[]): string[] {
  const items: string[] = [];
  for (const line of lines) {
    if (line.startsWith("- ")) items.push(line.slice(2));
    else items.push(`${items.pop() ?? ""} ${line}`.trim());
  }
  return items;
}
