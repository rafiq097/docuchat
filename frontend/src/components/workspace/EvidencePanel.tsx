// Side panel that shows the exact source excerpt behind each citation of an answer, with links to open the
// file at the cited page. Opened from citation chips and source cards in chat messages.
"use client";

import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  Library,
  X,
} from "lucide-react";
import { useEffect } from "react";
import { documentViewUrl } from "@/lib/api";
import { Markdown } from "../chat/Markdown";
import { IconButton } from "../ui/Button";
import { useWorkspace } from "./WorkspaceContext";

/**
 * Excerpts are the document's own lines (code, outputs, lists). Markdown would join single lines into one
 * paragraph, so each line outside a table gets a hard break (two trailing spaces).
 */
function keepLineBreaks(snippet: string): string {
  return snippet
    .split("\n")
    .map((line, index, lines) => {
      const next = lines[index + 1];
      const isTableLine = line.trimStart().startsWith("|");
      return next && !isTableLine && line.trim() && next.trim() ? `${line}  ` : line;
    })
    .join("\n");
}

/** Shows one citation at a time; arrow keys and the chevrons step through the answer's sources. */
export function EvidencePanel() {
  const { evidence, openEvidence, closeEvidence, groups } = useWorkspace();

  const citations = evidence?.citations ?? [];
  const position = Math.max(
    0,
    citations.findIndex((item) => item.index === evidence?.active),
  );
  const citation = citations[position];

  // Left/right arrows move between sources and Escape closes, unless the user is typing somewhere.
  useEffect(() => {
    if (!evidence) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("textarea, input")) return;
      if (event.key === "Escape") closeEvidence();
      const step =
        event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      const next = evidence.citations[position + step];
      if (step && next) openEvidence({ ...evidence, active: next.index });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [evidence, position, openEvidence, closeEvidence]);

  if (!evidence || !citation) return null;

  const group = groups?.find((item) =>
    item.versions.some((version) => version.id === citation.documentId),
  );
  const isPdf =
    group?.versions.find((version) => version.id === citation.documentId)
      ?.mimeType === "application/pdf";
  const isOverview = citation.chunkId === null;
  const goTo = (offset: number) => {
    const next = citations[position + offset];
    if (next) openEvidence({ ...evidence, active: next.index });
  };

  return (
    <aside className="fixed inset-0 z-50 flex flex-col bg-canvas animate-fade lg:static lg:z-auto lg:w-[420px] lg:shrink-0 lg:border-l lg:border-line lg:animate-none xl:w-[460px]">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line pr-2 pl-4">
        <span className="text-[13.5px] font-medium">Sources</span>
        <span className="font-mono text-[12px] text-muted">
          {position + 1}/{citations.length}
        </span>
        <div className="flex-1" />
        <IconButton
          label="Previous source"
          onClick={() => goTo(-1)}
          disabled={position === 0}
        >
          <ChevronLeft size={17} />
        </IconButton>
        <IconButton
          label="Next source"
          onClick={() => goTo(1)}
          disabled={position === citations.length - 1}
        >
          <ChevronRight size={17} />
        </IconButton>
        <IconButton label="Close sources" onClick={closeEvidence}>
          <X size={17} />
        </IconButton>
      </header>

      <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-line px-4 py-2.5">
        {citations.map((item) => (
          <button
            key={item.index}
            type="button"
            onClick={() => openEvidence({ ...evidence, active: item.index })}
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12px] transition ${item.index === citation.index ? "bg-ink text-canvas" : "bg-fill text-ink-2 hover:bg-fill-2"}`}
          >
            <span className="font-mono">{item.index}</span>
            <span className="max-w-[120px] truncate">{item.filename}</span>
          </button>
        ))}
      </div>

      <div
        key={citation.index}
        className="flex-1 overflow-y-auto px-5 py-5 animate-fade"
      >
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-link-soft text-link">
            {isOverview ? <Library size={17} /> : <FileText size={17} />}
          </span>
          <div className="min-w-0">
            <p className="truncate text-[14.5px] font-medium text-ink">
              {citation.filename}
            </p>
            <p className="mt-0.5 text-[12.5px] text-muted">
              Version {citation.version}
              {isOverview
                ? ", document overview"
                : `, page ${citation.pageNumber}`}
            </p>
          </div>
        </div>

        <p className="mt-6 mb-2 text-[11.5px] font-medium tracking-wide text-muted uppercase">
          {isOverview ? "From your library" : "Exact excerpt"}
        </p>
        <div className="snippet-card">
          <Markdown className="answer text-[14px]">
            {keepLineBreaks(citation.snippet)}
          </Markdown>
        </div>

        {group && (
          <div className="mt-5 flex flex-wrap gap-2">
            <a
              href={documentViewUrl(
                citation.documentId,
                isPdf && !isOverview ? citation.pageNumber : undefined,
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-[13px] font-medium text-on-primary transition hover:opacity-90"
            >
              {isPdf && !isOverview
                ? `Open page ${citation.pageNumber}`
                : "Open file"}
              <ExternalLink size={14} />
            </a>
            <a
              href={`/documents/${group.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-3.5 text-[13px] font-medium text-ink transition hover:bg-fill"
            >
              Document details
              <ArrowUpRight size={14} />
            </a>
          </div>
        )}
      </div>
    </aside>
  );
}
