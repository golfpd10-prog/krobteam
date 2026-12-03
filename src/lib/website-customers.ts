// Pure string<->row transform for the Customers section of the
// "จัดการเว็บไซต์" form (WebsiteContentForm.tsx). content.js stores each
// customer group as `names` (one brand per line, "\n"-joined) plus a
// separate `logos` object keyed "brand:<name>" that has to stay in sync
// with `names` by hand -- editing that pair as raw text is exactly the
// footgun the approved plan called out ("ฟอร์มควรให้แก้เป็นรายชื่อ+โลโก้คู่กัน
// ต่อแถว แล้วแปลงกลับเป็น 2 ฟิลด์นี้เองตอน save"). This is that
// conversion, kept pure/standalone so it's testable without a browser.
export type CustomerRow = {
  name: string;
  logo: string;
};

export function customerNamesToRows(
  names: string,
  logos: Record<string, string>,
): CustomerRow[] {
  return names
    .split("\n")
    .map((name) => name.trim())
    .filter((name) => name.length > 0)
    .map((name) => ({
      name,
      logo: logos[`brand:${name}`] ?? "",
    }));
}

export function customerRowsToFields(
  rows: CustomerRow[],
): { names: string; logos: Record<string, string> } {
  const trimmedRows = rows
    .map((row) => ({ name: row.name.trim(), logo: row.logo }))
    .filter((row) => row.name.length > 0);

  const names = trimmedRows.map((row) => row.name).join("\n");
  const logos: Record<string, string> = {};

  for (const row of trimmedRows) {
    logos[`brand:${row.name}`] = row.logo;
  }

  return { names, logos };
}
