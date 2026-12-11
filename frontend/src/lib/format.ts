const dateFormat = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });
const fullDateFormat = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });

export function formatDate(iso: string): string {
  const date = new Date(iso);
  const minutes = (Date.now() - date.getTime()) / 60_000;
  if (minutes < 1)
    return "Just now";
  if (minutes < 60)
    return `${Math.floor(minutes)}m ago`;
  if (minutes < 60 * 24)
    return `${Math.floor(minutes / 60)}h ago`;
  return date.getFullYear() === new Date().getFullYear() ? dateFormat.format(date) : fullDateFormat.format(date);
}

export function formatSize(bytes: number): string {
  if (bytes < 1024)
    return `${bytes} B`;
  if (bytes < 1024 * 1024)
    return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function documentFacts(document: { pageCount: number | null; tableCount: number | null; fileSizeBytes: number }): string {
  const facts = [];
  if (document.pageCount)
    facts.push(plural(document.pageCount, "page"));
  if (document.tableCount)
    facts.push(plural(document.tableCount, "table"));
  facts.push(formatSize(document.fileSizeBytes));
  return facts.join(", ");
}
