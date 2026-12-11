"use client";

import { ArrowUpRight, ExternalLink, FileText, X } from "lucide-react";
import { documentViewUrl } from "@/lib/api";
import { Markdown } from "../chat/Markdown";
import { IconButton } from "../ui/Button";
import { useWorkspace } from "./WorkspaceContext";

export function EvidencePanel() {
  const { evidence, openEvidence, closeEvidence, groups } = useWorkspace();
  if (!evidence) return null;

  const citation =
    evidence.citations.find((item) => item.index === evidence.active) ??
    evidence.citations[0];
  if (!citation) return null;
  const group = groups?.find((item) =>
    item.versions.some((version) => version.id === citation.documentId),
  );
  const isPdf =
    group?.versions.find((version) => version.id === citation.documentId)
      ?.mimeType === "application/pdf";

  return (
    <aside className="fixed inset-0 z-50 flex flex-col bg-canvas animate-fade lg:static lg:z-auto lg:w-[400px] lg:shrink-0 lg:border-l lg:border-line lg:animate-none xl:w-[440px]">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line pr-2 pl-4">
        <span className="text-[13.5px] font-medium">Sources</span>
        <div className="flex flex-1 items-center gap-1 overflow-x-auto">
          {evidence.citations.map((item) => (
            <button
              key={item.index}
              type="button"
              onClick={() => openEvidence({ ...evidence, active: item.index })}
              className={`h-6 min-w-6 rounded px-1.5 font-mono text-[11.5px] transition ${item.index === citation.index ? "bg-link text-white" : "bg-link-soft text-link hover:bg-link/20"}`}
            >
              {item.index}
            </button>
          ))}
        </div>
        <IconButton label="Close sources" onClick={closeEvidence}>
          <X size={17} />
        </IconButton>
      </header>

      <div
        key={citation.index}
        className="flex-1 overflow-y-auto px-5 py-5 animate-fade"
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border border-line text-muted">
            <FileText size={16} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[14.5px] font-medium text-ink">
              {citation.filename}
            </p>
            <p className="mt-0.5 font-mono text-[12px] text-muted">
              v{citation.version}, page {citation.pageNumber}
            </p>
          </div>
        </div>

        <div className="mt-5 border-l-2 border-link pl-4">
          <Markdown className="answer text-[14px]">{citation.snippet}</Markdown>
        </div>

        {group && (
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-[13.5px] font-medium text-link">
            <a
              href={documentViewUrl(
                citation.documentId,
                isPdf ? citation.pageNumber : undefined,
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 hover:underline"
            >
              {isPdf ? `View page ${citation.pageNumber}` : "View file"}
              <ExternalLink size={14} />
            </a>
            <a
              href={`/documents/${group.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 hover:underline"
            >
              Open document
              <ArrowUpRight size={14} />
            </a>
          </div>
        )}
      </div>
    </aside>
  );
}
