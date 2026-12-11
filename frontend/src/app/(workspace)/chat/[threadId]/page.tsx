"use client";

import { useParams } from "next/navigation";
import { ThreadView } from "@/components/chat/ThreadView";

export default function ThreadPage() {
  const { threadId } = useParams<{ threadId: string }>();
  return <ThreadView key={threadId} threadId={threadId} />;
}
