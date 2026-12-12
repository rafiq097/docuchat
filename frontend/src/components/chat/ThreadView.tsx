// A chat thread: paginated history (older messages load on scroll up), the composer for follow-ups, and a
// jump-to-latest button. Rendered by the /chat/[threadId] page.
"use client";

import { ArrowDown } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ApiError, errorMessage, request } from "@/lib/api";
import type { Message, Thread, ThreadPage } from "@/lib/types";
import { Spinner } from "../ui/Button";
import { useToast } from "../ui/Toast";
import { PageHeader } from "../workspace/PageHeader";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { Composer } from "./Composer";
import { MessageItem, ThinkingIndicator } from "./MessageItem";
import { takePendingQuestion } from "./pendingQuestion";

// Within this many pixels of the bottom, new content keeps the view pinned to the latest message.
const STICKY_BOTTOM_PX = 120;
const PAGE_SIZE = 20;
// Start fetching older messages this far before the user reaches the top.
const PREFETCH_MARGIN = "300px 0px 0px 0px";

export function ThreadView({ threadId }: { threadId: string }) {
  const { refreshThreads } = useWorkspace();
  const router = useRouter();
  const notify = useToast();

  const [thread, setThread] = useState<Thread | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sending, setSending] = useState(false);
  const [scope, setScope] = useState<string[]>([]);
  const [showJump, setShowJump] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const prependAnchor = useRef<{ height: number; top: number } | null>(null);
  const pinnedToBottom = useRef(true);

  // Declared before the effects because the first load sends a pending question with it.
  const send = useCallback(
    async (question: string, groupIds: string[]) => {
      const placeholderId = `pending-${Date.now()}`;
      pinnedToBottom.current = true;
      setSending(true);
      setMessages((current) => [
        ...current,
        {
          id: placeholderId,
          role: "user",
          content: question,
          abstained: false,
          createdAt: new Date().toISOString(),
          citations: [],
        },
      ]);
      try {
        const result = await request<{
          thread: Thread;
          userMessage: Message;
          assistantMessage: Message;
        }>(
          "POST",
          `/chats/${threadId}/messages`,
          groupIds.length ? { question, groupIds } : { question },
        );
        setMessages((current) => [
          ...current.filter((message) => message.id !== placeholderId),
          result.userMessage,
          result.assistantMessage,
        ]);
        setThread(result.thread);
        refreshThreads().catch(() => {});
        return true;
      } catch (error) {
        setMessages((current) =>
          current.filter((message) => message.id !== placeholderId),
        );
        notify(errorMessage(error), "error");
        return false;
      } finally {
        setSending(false);
      }
    },
    [threadId, refreshThreads, notify],
  );

  useEffect(() => {
    let cancelled = false;
    request<ThreadPage>("GET", `/chats/${threadId}?limit=${PAGE_SIZE}`).then(
      (page) => {
        if (cancelled) return;
        setThread(page.thread);
        setMessages(page.messages);
        setOlderCursor(page.hasMore ? page.nextCursor : null);
        const pending = takePendingQuestion(threadId);
        if (pending) {
          setScope(pending.groupIds);
          send(pending.question, pending.groupIds);
        }
      },
      (error: unknown) => {
        if (cancelled) return;
        notify(
          error instanceof ApiError && error.status === 404
            ? "That chat no longer exists."
            : errorMessage(error),
          "error",
        );
        router.replace("/chat");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [threadId, send, notify, router]);

  useLayoutEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const anchor = prependAnchor.current;
    if (anchor) {
      container.scrollTop = container.scrollHeight - anchor.height + anchor.top;
      prependAnchor.current = null;
    } else if (pinnedToBottom.current) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, sending]);

  useEffect(() => {
    const sentinel = topRef.current;
    if (!sentinel || !olderCursor || loadingOlder) return;
    const observer = new IntersectionObserver(
      async ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        setLoadingOlder(true);
        try {
          const page = await request<ThreadPage>(
            "GET",
            `/chats/${threadId}?limit=${PAGE_SIZE}&before=${encodeURIComponent(olderCursor)}`,
          );
          const container = scrollRef.current;
          if (container)
            prependAnchor.current = {
              height: container.scrollHeight,
              top: container.scrollTop,
            };
          setMessages((current) => [...page.messages, ...current]);
          setOlderCursor(page.hasMore ? page.nextCursor : null);
        } catch (error) {
          notify(errorMessage(error), "error");
        } finally {
          setLoadingOlder(false);
        }
      },
      { root: scrollRef.current, rootMargin: PREFETCH_MARGIN },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [threadId, olderCursor, loadingOlder, notify]);

  const onScroll = () => {
    const container = scrollRef.current;
    if (!container) return;
    pinnedToBottom.current =
      container.scrollHeight - container.scrollTop - container.clientHeight <
      STICKY_BOTTOM_PX;
    setShowJump(!pinnedToBottom.current);
  };

  const jumpToLatest = () => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  };

  return (
    <>
      <PageHeader title={thread?.title} />
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="flex-1 overflow-y-auto"
      >
        <div className="mx-auto w-full max-w-[760px] px-4 pt-6 pb-10 sm:px-6">
          <div ref={topRef} />
          {(loadingOlder || !thread) && (
            <div className="flex justify-center py-4 text-muted">
              <Spinner className="size-4" />
            </div>
          )}
          <div className="space-y-9">
            {messages.map((message) => (
              <MessageItem key={message.id} message={message} />
            ))}
            {sending && <ThinkingIndicator />}
          </div>
        </div>
      </div>
      <div className="relative px-3 pb-3 sm:px-6 sm:pb-5">
        <div className="composer-fade pointer-events-none absolute inset-x-0 -top-10 h-10" />
        {showJump && (
          <button
            type="button"
            onClick={jumpToLatest}
            aria-label="Jump to latest message"
            className="absolute -top-12 left-1/2 z-10 flex size-9 -translate-x-1/2 items-center justify-center rounded-full border border-line bg-raised text-ink shadow-pop transition animate-pop hover:bg-fill"
          >
            <ArrowDown size={16} />
          </button>
        )}
        <div className="mx-auto max-w-[700px]">
          <Composer
            onSend={(question) => send(question, scope)}
            busy={sending}
            scope={scope}
            onScopeChange={setScope}
            placeholder="Ask a follow-up"
          />
        </div>
      </div>
    </>
  );
}
