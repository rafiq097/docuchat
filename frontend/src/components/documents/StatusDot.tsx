import type { DocumentStatus } from "@/lib/types";

const dotColors: Record<Exclude<DocumentStatus, "processing">, string> = {
  ready: "bg-ok",
  failed: "bg-bad",
};

const labels: Record<DocumentStatus, string> = {
  ready: "Ready",
  processing: "Processing",
  failed: "Failed",
};

/** A small spinner while a file is being processed, otherwise a 6px status dot. */
export function StatusDot({ status }: { status: DocumentStatus }) {
  if (status === "processing") {
    return (
      <span
        role="img"
        aria-label={labels.processing}
        title={labels.processing}
        className="inline-block size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-ink/15 border-t-ink/70 motion-reduce:animate-none"
      />
    );
  }
  return <span role="img" aria-label={labels[status]} title={labels[status]} className={`inline-block size-1.5 shrink-0 rounded-full ${dotColors[status]}`} />;
}
