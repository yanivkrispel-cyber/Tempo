import { inflateRawSync } from "node:zlib";

/**
 * Reads a zip in memory (no file is written): the entries the central directory lists, stored or deflated, as the
 * whole-studio export writes them (System.IO.Compression, docs/41). No zip64, no encryption: an export that needs
 * either fails here loudly. The lockfile has no zip library, and node:zlib does the inflating.
 */
export function unzip(zip: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  // The end of central directory record: 22 bytes, then a comment of up to 64 KiB.
  let end = -1;
  for (let at = zip.length - 22; at >= Math.max(0, zip.length - 22 - 0xffff); at--) {
    if (zip.readUInt32LE(at) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new Error("Not a zip: no end of central directory record.");
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let index = 0; index < count; index++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error(`Zip entry ${index}: no central directory header.`);
    const method = zip.readUInt16LE(at + 10);
    const packed = zip.readUInt32LE(at + 20);
    const size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
    if (packed === 0xffffffff || local === 0xffffffff) throw new Error(`Zip entry ${name}: zip64 is not read here.`);
    if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error(`Zip entry ${name}: no local header.`);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + packed);
    const body = method === 0 ? Buffer.from(data) : method === 8 ? inflateRawSync(data) : null;
    if (!body) throw new Error(`Zip entry ${name}: compression method ${method} is not read here.`);
    if (body.length !== size) throw new Error(`Zip entry ${name}: ${body.length} bytes, the directory says ${size}.`);
    files.set(name, body);
    at += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

/** RFC 4180 CSV (quoted cells, doubled quotes, CRLF records) from UTF-8 with or without a BOM, as rows of cells. */
export function parseCsv(bytes: Buffer): string[][] {
  const text = bytes.toString("utf8").replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** A CSV with a header row, as records keyed by the header's names. */
export function csvRecords(bytes: Buffer): Record<string, string>[] {
  const [header, ...rows] = parseCsv(bytes);
  if (!header) return [];
  return rows.map((cells) => Object.fromEntries(header.map((name, index) => [name, cells[index] ?? ""])));
}
