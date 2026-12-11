import type { DocumentStatus } from "@/lib/types";

const colors: Record<DocumentStatus, string> = {
  ready: "bg-ok",
  processing: "bg-busy animate-pulse",
  failed: "bg-bad",
};

const labels: Record<DocumentStatus, string> = {
  ready: "Ready",
  processing: "Processing",
  failed: "Failed",
};

export function StatusDot({ status }: { status: DocumentStatus }) {
  return (
    <span
      role="img"
      aria-label={labels[status]}
      title={labels[status]}
      className={`inline-block size-1.5 shrink-0 rounded-full ${colors[status]}`}
    />
  );
}
