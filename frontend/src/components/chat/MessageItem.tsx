// One chat message: the user's question bubble, or an assistant answer with inline citation chips (with a
// hover preview), source cards, copy, and the staged "reading your documents" indicator. Used by ThreadView.
"use client";

import { Check, Copy, FileText, Library, SearchX } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Components } from "react-markdown";
import type { Citation, Message } from "@/lib/types";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { Markdown } from "./Markdown";

// Matches "[1]" and "[1, 3]" but not markdown links like "[1](url)".
const CITATION_PATTERN = /\[(\d+(?:\s*,\s*\d+)*)\](?!\()/g;
const COPIED_RESET_MS = 1500;
// The hover preview shows this much of the excerpt; the full text is in the sources panel.
const PREVIEW_CHARS = 220;

/** Turns verified [n] markers into #cite-n links that the custom link renderer draws as chips. */
function linkCitations(content: string, citations: Citation[]): string {
  const known = new Set(citations.map((citation) => citation.index));
  return content.replace(CITATION_PATTERN, (match, list: string) => {
    const indices = list.split(",").map((part) => Number(part.trim()));
    if (!indices.every((index) => known.has(index))) return match;
    return indices.map((index) => `[${index}](#cite-${index})`).join("");
  });
}

/** Plain-text preview of an excerpt: Markdown table pipes and extra whitespace removed. */
function previewText(snippet: string): string {
  const flat = snippet
    .replace(/\|?\s*-{3,}\s*\|?/g, " ")
    .replace(/[|#*`]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > PREVIEW_CHARS
    ? `${flat.slice(0, PREVIEW_CHARS).trimEnd()}...`
    : flat;
}

function locationLabel(citation: Citation): string {
  return citation.chunkId === null
    ? `v${citation.version}, overview`
    : `v${citation.version}, page ${citation.pageNumber}`;
}

export function MessageItem({ message }: { message: Message }) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end animate-rise">
        <div className="max-w-[85%] rounded-3xl rounded-br-lg bg-bubble px-4.5 py-3 text-[15px] leading-relaxed whitespace-pre-wrap text-ink sm:max-w-[75%]">
          {message.content}
        </div>
      </div>
    );
  }
  return message.abstained ? (
    <AbstainedMessage message={message} />
  ) : (
    <AssistantMessage message={message} />
  );
}

// The preview is about this tall; a chip closer than this to the top of the chat opens it below instead.
const PREVIEW_FLIP_PX = 220;

/** A citation chip; hovering or focusing it previews the source, clicking opens the sources panel. */
function CitationChip({ citation, active, onOpen }: { citation: Citation; active: boolean; onOpen: () => void }) {
  const [below, setBelow] = useState(false);
  const choosePlacement = (element: HTMLElement) => {
    const scroller = element.closest(".overflow-y-auto");
    const topLimit = scroller ? scroller.getBoundingClientRect().top : 0;
    setBelow(element.getBoundingClientRect().top - topLimit < PREVIEW_FLIP_PX);
  };
  const placement = below ? "top-full mt-2 -translate-y-1" : "bottom-full mb-2 translate-y-1";

  return (
    <span
      className="group/cite relative inline-block"
      onMouseEnter={(event) => choosePlacement(event.currentTarget)}
      onFocus={(event) => choosePlacement(event.currentTarget)}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Source ${citation.index}: ${citation.filename}, ${locationLabel(citation)}`}
        className={`mx-px inline-flex h-[19px] min-w-[19px] translate-y-[-1.5px] items-center justify-center rounded-md px-1 align-middle font-mono text-[11px] leading-none font-medium transition ${active ? "bg-link text-white" : "bg-link-soft text-link hover:bg-link hover:text-white"}`}
      >
        {citation.index}
      </button>
      <span
        role="tooltip"
        className={`pointer-events-none invisible absolute left-1/2 z-30 w-[300px] -translate-x-1/2 rounded-xl border border-line bg-raised p-3 text-left opacity-0 shadow-pop transition duration-150 group-hover/cite:visible group-hover/cite:translate-y-0 group-hover/cite:opacity-100 group-focus-within/cite:visible group-focus-within/cite:translate-y-0 group-focus-within/cite:opacity-100 ${placement}`}
      >
        <span className="flex items-center gap-1.5 text-[12px] font-medium text-ink">
          <FileText size={13} className="shrink-0 text-link" />
          <span className="truncate">{citation.filename}</span>
        </span>
        <span className="mt-0.5 block text-[11.5px] text-muted">{locationLabel(citation)}</span>
        <span className="mt-2 block text-[12.5px] leading-relaxed text-ink-2">{previewText(citation.snippet)}</span>
      </span>
    </span>
  );
}

/** Cards under an answer, one per cited source, in citation order. */
function SourceCards({
  citations,
  activeIndex,
  onOpen,
}: {
  citations: Citation[];
  activeIndex: number | null;
  onOpen: (index: number) => void;
}) {
  return (
    <div className="mt-4 flex flex-wrap gap-2">
      {citations.map((citation) => (
        <button
          key={citation.index}
          type="button"
          onClick={() => onOpen(citation.index)}
          className={`group flex max-w-[260px] items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left transition ${activeIndex === citation.index ? "border-link bg-link-soft" : "border-line hover:border-ink/20 hover:bg-fill"}`}
        >
          <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-fill-2 font-mono text-[10.5px] text-ink-2">
            {citation.index}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[12.5px] font-medium text-ink">
              {citation.filename}
            </span>
            <span className="block text-[11px] text-muted">
              {locationLabel(citation)}
            </span>
          </span>
          {citation.chunkId === null && (
            <Library size={13} className="shrink-0 text-muted" />
          )}
        </button>
      ))}
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_RESET_MS);
  };
  return (
    <button
      type="button"
      onClick={copy}
      aria-label="Copy answer"
      title="Copy answer"
      className="flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted transition hover:bg-fill hover:text-ink"
    >
      {copied ? <Check size={14} /> : <Copy size={14} />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function AssistantMessage({ message }: { message: Message }) {
  const { evidence, openEvidence } = useWorkspace();
  const citations = message.citations;
  const isOpen = evidence !== null && evidence.citations === citations;
  const activeIndex = isOpen ? evidence.active : null;

  const components = useMemo<Components>(
    () => ({
      a: ({ href, children }) => {
        const index = href?.startsWith("#cite-") ? Number(href.slice(6)) : null;
        const citation =
          index === null
            ? undefined
            : citations.find((item) => item.index === index);
        if (!citation)
          return (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="text-link hover:underline"
            >
              {children}
            </a>
          );
        return (
          <CitationChip
            citation={citation}
            active={activeIndex === citation.index}
            onOpen={() => openEvidence({ citations, active: citation.index })}
          />
        );
      },
    }),
    [citations, activeIndex, openEvidence],
  );

  return (
    <div className="group max-w-[700px] animate-rise">
      <Markdown className="answer" components={components}>
        {linkCitations(message.content, citations)}
      </Markdown>
      {citations.length > 0 && (
        <SourceCards
          citations={citations}
          activeIndex={activeIndex}
          onOpen={(index) => openEvidence({ citations, active: index })}
        />
      )}
      <div className="mt-2 flex h-7 items-center gap-1 opacity-70 transition group-hover:opacity-100">
        <CopyButton
          text={message.content
            .replace(CITATION_PATTERN, "")
            .replace(/[ \t]+([.,;:!?])/g, "$1")}
        />
      </div>
    </div>
  );
}

/** The engine found nothing in the documents that supports an answer; says so plainly with next steps. */
function AbstainedMessage({ message }: { message: Message }) {
  return (
    <div className="max-w-[640px] animate-rise rounded-2xl border border-line bg-fill px-4.5 py-4">
      <p className="flex items-center gap-2 text-[13.5px] font-medium text-ink">
        <SearchX size={16} className="text-muted" />
        Not found in your documents
      </p>
      <Markdown className="answer mt-1.5 text-[14.5px] text-muted">
        {message.content}
      </Markdown>
    </div>
  );
}

// Each stage label appears after this many milliseconds, mirroring the real pipeline steps.
const THINKING_STAGES: Array<{ afterMs: number; label: string }> = [
  { afterMs: 0, label: "Searching your documents" },
  { afterMs: 1500, label: "Reading the most relevant passages" },
  { afterMs: 4000, label: "Writing the answer and checking citations" },
  { afterMs: 12000, label: "Taking a closer look, almost there" },
];

/** Shown while an answer is generated; steps through the pipeline stages with a soft text shimmer. */
export function ThinkingIndicator() {
  const [stage, setStage] = useState(0);
  useEffect(() => {
    const timers = THINKING_STAGES.slice(1).map((item, index) =>
      setTimeout(() => setStage(index + 1), item.afterMs),
    );
    return () => timers.forEach(clearTimeout);
  }, []);

  return (
    <div
      className="flex items-center gap-3 text-[14px] animate-fade"
      role="status"
      aria-live="polite"
    >
      <span className="relative flex size-5 items-center justify-center">
        <span className="absolute inset-0 animate-ping rounded-full bg-link/20" />
        <span className="size-2 rounded-full bg-link" />
      </span>
      <span key={stage} className="shimmer-text animate-fade">
        {THINKING_STAGES[stage]?.label}
      </span>
    </div>
  );
}
