"use client";

import { Check, Copy, SearchX } from "lucide-react";
import { useMemo, useState } from "react";
import type { Components } from "react-markdown";
import { plural } from "@/lib/format";
import type { Citation, Message } from "@/lib/types";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { Markdown } from "./Markdown";

// Matches "[1]" and "[1, 3]" but not markdown links like "[1](url)".
const CITATION_PATTERN = /\[(\d+(?:\s*,\s*\d+)*)\](?!\()/g;
const COPIED_RESET_MS = 1500;

function linkCitations(content: string, citations: Citation[]): string {
  const known = new Set(citations.map((citation) => citation.index));
  return content.replace(CITATION_PATTERN, (match, list: string) => {
    const indices = list.split(",").map((part) => Number(part.trim()));
    if (!indices.every((index) => known.has(index))) return match;
    return indices.map((index) => `[${index}](#cite-${index})`).join("");
  });
}

export function MessageItem({ message }: { message: Message }) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end animate-rise">
        <div className="max-w-[85%] rounded-2xl rounded-br-md bg-bubble px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap text-ink sm:max-w-[75%]">
          {message.content}
        </div>
      </div>
    );
  }
  return <AssistantMessage message={message} />;
}

function AssistantMessage({ message }: { message: Message }) {
  const { evidence, openEvidence } = useWorkspace();
  const citations = message.citations;
  const isOpen = evidence !== null && evidence.citations === citations;
  const sourceFiles = new Set(citations.map((citation) => citation.filename))
    .size;

  const [copied, setCopied] = useState(false);

  const components = useMemo<Components>(
    () => ({
      a: ({ href, children }) => {
        const index = href?.startsWith("#cite-") ? Number(href.slice(6)) : null;
        if (index === null)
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
        const active = isOpen && evidence?.active === index;
        return (
          <button
            type="button"
            onClick={() => openEvidence({ citations, active: index })}
            aria-label={`Show source ${index}`}
            className={`mx-px inline-flex h-[18px] min-w-[18px] translate-y-[-1.5px] items-center justify-center rounded px-1 align-middle font-mono text-[11px] leading-none transition ${active ? "bg-link text-white" : "bg-link-soft text-link hover:bg-link hover:text-white"}`}
          >
            {index}
          </button>
        );
      },
    }),
    [citations, evidence, isOpen, openEvidence],
  );

  const copy = async () => {
    await navigator.clipboard.writeText(
      message.content.replace(CITATION_PATTERN, ""),
    );
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_RESET_MS);
  };

  return (
    <div className="group max-w-[680px] animate-rise">
      {message.abstained && (
        <p className="mb-2 flex items-center gap-1.5 text-[13px] font-medium text-muted">
          <SearchX size={15} />
          Not found in your documents
        </p>
      )}
      <Markdown
        className={`answer ${message.abstained ? "text-muted" : ""}`}
        components={components}
      >
        {linkCitations(message.content, citations)}
      </Markdown>
      <div className="mt-2.5 flex h-7 items-center gap-1 text-muted">
        <button
          type="button"
          onClick={copy}
          aria-label="Copy answer"
          className="flex size-7 items-center justify-center rounded-md transition hover:bg-fill hover:text-ink"
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
        {citations.length > 0 && (
          <button
            type="button"
            onClick={() =>
              openEvidence({ citations, active: citations[0]?.index ?? 1 })
            }
            className="h-7 rounded-md px-2 text-[12.5px] transition hover:bg-fill hover:text-ink"
          >
            {plural(citations.length, "source")} from{" "}
            {plural(sourceFiles, "file")}
          </button>
        )}
      </div>
    </div>
  );
}

export function ThinkingIndicator() {
  return (
    <div
      className="flex items-center gap-2.5 text-[14px] text-muted animate-fade"
      role="status"
    >
      <span className="flex gap-1">
        {[0, 1, 2].map((dot) => (
          <span
            key={dot}
            className="size-1.5 animate-pulse rounded-full bg-muted"
            style={{ animationDelay: `${dot * 180}ms` }}
          />
        ))}
      </span>
      Reading your documents
    </div>
  );
}
