"use client";

import { useState } from "react";
import { errorMessage, request } from "@/lib/api";
import type { DocumentGroup } from "@/lib/types";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { useToast } from "../ui/Toast";
import { useWorkspace } from "../workspace/WorkspaceContext";

interface SameNameDialogProps {
  file: File | null;
  existing: DocumentGroup | null;
  onChoose: (asNewVersion: boolean) => void;
  onCancel: () => void;
}

export function SameNameDialog({
  file,
  existing,
  onChoose,
  onCancel,
}: SameNameDialogProps) {
  return (
    <Dialog
      open={file !== null && existing !== null}
      onClose={onCancel}
      title="This file is already in your documents"
      description={
        <>
          <span className="text-ink">{file?.name}</span> matches{" "}
          <span className="text-ink">{existing?.name}</span>. Upload it as the
          next version, or keep both as separate documents?
        </>
      }
      footer={
        <>
          <Button variant="ghost" onClick={() => onChoose(false)}>
            Keep separate
          </Button>
          <Button variant="primary" onClick={() => onChoose(true)}>
            Upload as new version
          </Button>
        </>
      }
    >
      <p className="rounded-lg bg-fill px-3.5 py-3 text-[13px] leading-relaxed text-ink-2">
        A new version replaces the current one in answers once it finishes
        processing. Older versions stay in the history until you delete them.
      </p>
    </Dialog>
  );
}

interface DuplicateDialogProps {
  group: DocumentGroup | null;
  onClose: () => void;
}

/** Suggests merging a new upload into a document whose content looks almost the same. */
export function DuplicateDialog({ group, onClose }: DuplicateDialogProps) {
  const { refreshGroups } = useWorkspace();
  const notify = useToast();
  const duplicate = group?.possibleDuplicateOf;

  const [busy, setBusy] = useState<"replace" | "keep" | null>(null);

  const act = async (choice: "replace" | "keep") => {
    if (!group || !duplicate) return;
    setBusy(choice);
    try {
      if (choice === "replace" && group.activeVersion)
        await request("POST", `/documents/${group.activeVersion.id}/supersede/${duplicate.groupId}`);
      else await request("POST", `/document-groups/${group.id}/keep-separate/${duplicate.groupId}`);
      await refreshGroups();
      notify(
        choice === "replace"
          ? `Saved as the new version of ${duplicate.name}`
          : "Kept as separate documents",
      );
      onClose();
    } catch (error) {
      notify(errorMessage(error), "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog
      open={Boolean(duplicate)}
      onClose={onClose}
      title="Looks like a newer version"
      description={
        <>
          <span className="text-ink">{group?.name}</span> is{" "}
          {Math.round((duplicate?.similarity ?? 0) * 100)}% similar to{" "}
          <span className="text-ink">{duplicate?.name}</span>. Replacing makes
          it the current version of that document, so answers stop quoting the
          old one.
        </>
      }
      footer={
        <>
          <Button
            variant="ghost"
            busy={busy === "keep"}
            disabled={busy !== null}
            onClick={() => act("keep")}
          >
            Keep both
          </Button>
          <Button
            variant="primary"
            busy={busy === "replace"}
            disabled={busy !== null}
            onClick={() => act("replace")}
          >
            Replace old version
          </Button>
        </>
      }
    />
  );
}
