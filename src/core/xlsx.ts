// A one-sheet Excel workbook, written without a library: its few XML parts in a zip that compresses nothing. Every
// cell is a text, a number or a date, never a formula, whatever a source wrote. Portable (Node and Workers).
export type Cell = string | number | Date | null;

const enc = new TextEncoder();
const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
const crc32 = (b: Uint8Array): number => ~b.reduce((c, x) => CRC[(c ^ x) & 255]! ^ (c >>> 8), ~0) >>> 0;

/** The files in a zip, stored as they are. */
function zip(files: [string, string][]): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let at = 0;
  for (const [name, text] of files) {
    const [n, data] = [enc.encode(name), enc.encode(text)];
    const crc = crc32(data);
    const header = (signature: number, start: number[]) => {
      const h = new DataView(new ArrayBuffer(start.length * 2 + 4 + 12 + 4));
      h.setUint32(0, signature, true);
      start.forEach((v, i) => h.setUint16(4 + i * 2, v, true));
      const o = 4 + start.length * 2;
      h.setUint32(o, crc, true);
      h.setUint32(o + 4, data.length, true);
      h.setUint32(o + 8, data.length, true);
      h.setUint16(o + 12, n.length, true);
      return new Uint8Array(h.buffer);
    };
    // version, flags (UTF-8 names), method (stored), time, date (1980-01-01)
    const local = header(0x04034b50, [20, 0x0800, 0, 0, 33]);
    const tail = new DataView(new ArrayBuffer(14));
    tail.setUint32(10, at, true);
    central.push(header(0x02014b50, [20, 20, 0x0800, 0, 0, 33]), new Uint8Array(tail.buffer), n);
    parts.push(local, n, data);
    at += local.length + n.length + data.length;
  }
  const size = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, at, true);
  const out = new Uint8Array(at + size + 22);
  let o = 0;
  for (const p of [...parts, ...central, new Uint8Array(end.buffer)]) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Text as XML takes it: escaped, without the characters XML refuses, at most what a cell holds. */
const xml = (s: string): string =>
  // eslint-disable-next-line no-control-regex
  s.slice(0, 32_000).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const column = (i: number): string => (i >= 26 ? column(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));

function cell(v: Cell, ref: string, style: number): string {
  if (v === null || v === "") return "";
  if (typeof v === "number") return `<c r="${ref}"><v>${v}</v></c>`;
  if (v instanceof Date) return `<c r="${ref}" s="2"><v>${Math.floor(v.getTime() / 86_400_000) + 25_569}</v></c>`; // days since 1899-12-30
  return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ""}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** The workbook's bytes: the columns with their widths in characters, a header that stays in view and filters, the rows. */
export function xlsx(sheet: string, columns: { title: string; width: number }[], rows: Cell[][]): Uint8Array<ArrayBuffer> {
  const line = (cells: Cell[], r: number, style = 0) => `<row r="${r}">${cells.map((v, i) => cell(v, `${column(i)}${r}`, style)).join("")}</row>`;
  const last = `${column(columns.length - 1)}${rows.length + 1}`;
  return zip([
    ["[Content_Types].xml", `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ["_rels/.rels", `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${RELS}"><sheets><sheet name="${xml(sheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${RELS}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", `${HEAD}<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ["xl/worksheets/sheet1.xml", `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"/>`).join("")}</cols><sheetData>${line(columns.map((c) => c.title), 1, 1)}${rows.map((r, i) => line(r, i + 2)).join("")}</sheetData><autoFilter ref="A1:${last}"/></worksheet>`],
  ]);
}
