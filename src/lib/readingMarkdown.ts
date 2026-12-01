type ReadingGroup =
  | { kind: "line"; text: string; index: number }
  | { kind: "table"; header: string[]; rows: string[][]; index: number }
  | { kind: "list"; ordered: boolean; rows: string[]; index: number };

const cells = (line: string) => line.trim().slice(1, -1).split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll("\\|", "|"));
const tableLine = (line: string | undefined) => Boolean(line?.trim().match(/^\|.*\|$/));
const tag = /^(?:(\d+)\.|[-*])\s+(.+)$/;

export function groupReadingLines(lines: string[]): ReadingGroup[] {
  const groups: ReadingGroup[] = [];
  for (let i = 0; i < lines.length;) {
    const index = i;
    const line = lines[i].trim();
    if (tableLine(line) && tableLine(lines[i + 1])) {
      const header = cells(line);
      const separators = cells(lines[i + 1]);
      if (header.length === separators.length && separators.every(value => /^:?-{3,}:?$/.test(value))) {
        const rows: string[][] = [];
        i += 2;
        while (tableLine(lines[i])) {
          const row = cells(lines[i++]);
          rows.push(header.map((_, column) => row[column] ?? ""));
        }
        groups.push({ kind: "table", header, rows, index });
        continue;
      }
    }
    const first = tag.exec(line);
    if (first) {
      const ordered = Boolean(first[1]);
      const rows = [first[2]];
      i++;
      for (; i < lines.length; i++) {
        const match = tag.exec(lines[i].trim());
        if (!match || Boolean(match[1]) !== ordered) break;
        rows.push(match[2]);
      }
      groups.push({ kind: "list", ordered, index, rows });
    } else {
      groups.push({ kind: "line", text: lines[i++], index });
    }
  }
  return groups;
}
