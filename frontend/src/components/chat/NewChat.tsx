// The empty "new chat" screen: headline, composer and starter questions built from the user's documents.
// Rendered by the /chat page.
"use client";

import { ArrowUpRight, FileText, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { errorMessage, request } from "@/lib/api";
import type { DocumentGroup, Thread } from "@/lib/types";
import { useToast } from "../ui/Toast";
import { PageHeader } from "../workspace/PageHeader";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { Composer } from "./Composer";
import { setPendingQuestion } from "./pendingQuestion";

const MAX_SUGGESTIONS = 4;

/**
 * Starter questions from the user's ready documents: a summary request for the newest ones, then questions
 * about their detected topics. Every suggestion is answerable from the documents by construction.
 */
function buildSuggestions(groups: DocumentGroup[]): string[] {
  const ready = groups.filter(
    (group) => group.activeVersion?.status === "ready",
  );
  const summaries = ready.slice(0, 2).map((group) => `Summarize ${group.name}`);
  const topics = ready.flatMap((group) =>
    (group.activeVersion?.detectedTopics ?? [])
      .slice(0, 2)
      .map((topic) => `What do my documents say about ${topic.toLowerCase()}?`),
  );
  const all =
    ready.length > 1
      ? ["What documents do I have?", ...summaries, ...topics]
      : [...summaries, ...topics];
  return all.slice(0, MAX_SUGGESTIONS);
}

export function NewChat() {
  const { groups, refreshThreads } = useWorkspace();
  const router = useRouter();
  const notify = useToast();
  const requestedScope = useSearchParams().get("scope");
  const hasReady =
    groups?.some((group) => group.activeVersion?.status === "ready") ?? true;

  const [scope, setScope] = useState<string[]>(
    requestedScope ? [requestedScope] : [],
  );
  const [creating, setCreating] = useState(false);
  const suggestions = buildSuggestions(groups ?? []);

  const start = async (question: string) => {
    setCreating(true);
    try {
      const { thread } = await request<{ thread: Thread }>(
        "POST",
        "/chats",
        {},
      );
      setPendingQuestion({ threadId: thread.id, question, groupIds: scope });
      router.push(`/chat/${thread.id}`);
      refreshThreads().catch(() => {});
      return true;
    } catch (error) {
      notify(errorMessage(error), "error");
      setCreating(false);
      return false;
    }
  };

  return (
    <>
      <PageHeader />
      <div className="flex flex-1 flex-col justify-center overflow-y-auto px-4 pb-[12vh] sm:px-6">
        <div className="mx-auto w-full max-w-[700px] animate-rise">
          <span className="mb-5 flex size-11 items-center justify-center rounded-2xl bg-link-soft text-link">
            <Sparkles size={20} />
          </span>
          <h1 className="text-[26px] font-semibold tracking-[-0.025em] sm:text-[32px]">
            What do you want to know?
          </h1>
          <p className="mt-2 mb-7 text-[15px] text-muted">
            {hasReady ? (
              "Answers come only from your documents, with the exact source of every claim."
            ) : (
              <>
                Start by{" "}
                <Link
                  href="/documents"
                  className="font-medium text-ink underline underline-offset-4"
                >
                  uploading a document
                </Link>
                . Answers come only from your files.
              </>
            )}
          </p>
          <Composer
            onSend={start}
            busy={creating}
            scope={scope}
            onScopeChange={setScope}
          />
          {suggestions.length > 0 && (
            <div className="mt-5 grid gap-2 sm:grid-cols-2">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  disabled={creating}
                  onClick={() => start(suggestion)}
                  className="group flex items-center gap-2.5 rounded-xl border border-line px-3.5 py-2.5 text-left text-[13.5px] text-ink-2 transition hover:border-ink/20 hover:bg-fill hover:text-ink disabled:opacity-50"
                >
                  <FileText size={15} className="shrink-0 text-muted" />
                  <span className="min-w-0 flex-1 truncate">{suggestion}</span>
                  <ArrowUpRight
                    size={14}
                    className="shrink-0 text-muted opacity-0 transition group-hover:opacity-100"
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
