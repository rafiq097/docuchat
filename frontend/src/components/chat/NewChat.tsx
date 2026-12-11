"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { errorMessage, request } from "@/lib/api";
import type { Thread } from "@/lib/types";
import { useToast } from "../ui/Toast";
import { PageHeader } from "../workspace/PageHeader";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { Composer } from "./Composer";
import { setPendingQuestion } from "./pendingQuestion";

export function NewChat() {
  const { groups, refreshThreads } = useWorkspace();
  const router = useRouter();
  const notify = useToast();
  const requestedScope = useSearchParams().get("scope");
  const hasReady = groups?.some((group) => group.activeVersion?.status === "ready") ?? true;

  const [scope, setScope] = useState<string[]>(requestedScope ? [requestedScope] : []);
  const [creating, setCreating] = useState(false);

  const start = async (question: string) => {
    setCreating(true);
    try {
      const { thread } = await request<{ thread: Thread }>("POST", "/chats", {});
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
          <h1 className="text-[26px] font-semibold tracking-[-0.025em] sm:text-[30px]">What do you want to know?</h1>
          <p className="mt-2 mb-7 text-[15px] text-muted">
            {hasReady ? (
              "Answers come only from your documents, with the source of every claim."
            ) : (
              <>
                Start by{" "}
                <Link href="/documents" className="font-medium text-ink underline underline-offset-4">
                  uploading a document
                </Link>
                . Answers come only from your files.
              </>
            )}
          </p>
          <Composer onSend={start} busy={creating} scope={scope} onScopeChange={setScope} />
        </div>
      </div>
    </>
  );
}
