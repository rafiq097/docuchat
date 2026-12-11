function formatCell(cell: string): string {
  return cell.replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|');
}

export function toMarkdownTable(rows: string[][]): string {
  const columnCount = Math.max(...rows.map((row) => row.length));
  const lines = rows.map((row) => {
    const cells = Array.from({ length: columnCount }, (_, index) => formatCell(row[index] ?? ''));
    return `| ${cells.join(' | ')} |`;
  });

  const separator = `| ${Array.from({ length: columnCount }, () => '---').join(' | ')} |`;
  lines.splice(1, 0, separator);
  return lines.join('\n');
}
