// Markdown renderer for answers and source snippets (GFM tables, code blocks with copy). Used by chat
// messages and the sources panel.
"use client";

import { Check, Copy } from "lucide-react";
import { useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

const COPIED_RESET_MS = 1500;

/** Flattens rendered children back to plain text so a code block can be copied exactly. */
function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node)
    return textOf((node.props as { children?: ReactNode }).children);
  return "";
}

/** A fenced code block with a language label and a one-click copy button. */
function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const code = textOf(children).replace(/\n$/, "");
  const languageClass =
    (children as { props?: { className?: string } } | undefined)?.props
      ?.className ?? "";
  const language = /language-([\w-]+)/.exec(languageClass)?.[1] ?? "code";

  const copy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_RESET_MS);
  };

  return (
    <div className="code-block">
      <div className="flex h-8 items-center justify-between pr-1.5 pl-3.5 text-[11.5px] text-muted">
        <span className="font-mono">{language}</span>
        <button
          type="button"
          onClick={copy}
          aria-label="Copy code"
          className="flex h-6 items-center gap-1 rounded-md px-1.5 transition hover:bg-fill-2 hover:text-ink"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre>{children}</pre>
    </div>
  );
}

const baseComponents: Components = {
  table: ({ children }) => (
    <div className="md-table">
      <table>{children}</table>
    </div>
  ),
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-link underline-offset-2 hover:underline"
    >
      {children}
    </a>
  ),
};

interface MarkdownProps {
  children: string;
  className?: string;
  components?: Components;
}

/** Renders trusted-shape Markdown; raw HTML is never rendered, so document text cannot inject markup. */
export function Markdown({ children, className, components }: MarkdownProps) {
  return (
    <div className={className}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{ ...baseComponents, ...components }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
