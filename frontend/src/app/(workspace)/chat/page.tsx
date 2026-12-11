import { Suspense } from "react";
import { NewChat } from "@/components/chat/NewChat";

export default function NewChatPage() {
  return (
    <Suspense>
      <NewChat />
    </Suspense>
  );
}
