export interface PendingQuestion {
  threadId: string;
  question: string;
  groupIds: string[];
}

// One-shot handoff: the new-chat page creates a thread, then the thread page sends the first question.
let pending: PendingQuestion | null = null;

export function setPendingQuestion(next: PendingQuestion): void {
  pending = next;
}

export function takePendingQuestion(threadId: string): PendingQuestion | null {
  if (pending?.threadId !== threadId)
    return null;
  const taken = pending;
  pending = null;
  return taken;
}
