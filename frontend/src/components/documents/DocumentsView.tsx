"use client";

import {
  Ellipsis,
  ExternalLink,
  FileText,
  MessageSquare,
  Trash2,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type DragEvent } from "react";
import { documentViewUrl, errorMessage, request } from "@/lib/api";
import { documentFacts, formatDate } from "@/lib/format";
import type { DocumentGroup, DocumentVersion } from "@/lib/types";
import { Button, iconButtonClass, Spinner } from "../ui/Button";
import { ConfirmDialog } from "../ui/Dialog";
import { Menu } from "../ui/Menu";
import { useToast } from "../ui/Toast";
import { PageHeader } from "../workspace/PageHeader";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { DuplicateDialog, SameNameDialog } from "./DocumentDialogs";
import { StatusDot } from "./StatusDot";

export const ACCEPTED_TYPES = ".pdf,.docx,.csv,.md,.txt";

interface Conflict {
  file: File;
  existing: DocumentGroup;
}

export function DocumentsView() {
  const { groups, refreshGroups } = useWorkspace();
  const notify = useToast();

  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [watched, setWatched] = useState<string[]>([]);
  const [reviewing, setReviewing] = useState<DocumentGroup | null>(null);
  const [deleting, setDeleting] = useState<DocumentGroup | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  // A file uploaded during this visit that finished as a likely duplicate opens the review dialog on its own.
  const autoReview =
    groups?.find(
      (group) =>
        group.possibleDuplicateOf &&
        group.activeVersion &&
        watched.includes(group.activeVersion.id),
    ) ?? null;
  const reviewed = reviewing ?? autoReview;

  const conflict = conflicts[0] ?? null;

  const upload = async (file: File, groupId?: string) => {
    setUploading((count) => count + 1);
    try {
      const form = new FormData();
      if (groupId) form.append("groupId", groupId);
      form.append("file", file);
      const { document } = await request<{ document: DocumentVersion }>(
        "POST",
        "/documents/upload",
        form,
      );
      setWatched((current) => [...current, document.id]);
      await refreshGroups();
    } catch (error) {
      notify(`${file.name}: ${errorMessage(error)}`, "error");
    } finally {
      setUploading((count) => count - 1);
    }
  };

  const handleFiles = (files: FileList | null) => {
    const found: Conflict[] = [];
    for (const file of Array.from(files ?? [])) {
      const name = file.name.toLowerCase();
      const existing = groups?.find(
        (group) =>
          group.name.toLowerCase() === name ||
          group.versions.some(
            (version) => version.filename.toLowerCase() === name,
          ),
      );
      if (existing) found.push({ file, existing });
      else upload(file);
    }
    setConflicts((current) => [...current, ...found]);
  };

  const resolveConflict = (asNewVersion: boolean | null) => {
    const [conflict, ...rest] = conflicts;
    setConflicts(rest);
    if (conflict && asNewVersion !== null)
      upload(conflict.file, asNewVersion ? conflict.existing.id : undefined);
  };

  const closeReview = () => {
    const versionId = reviewed?.activeVersion?.id;
    setWatched((current) => current.filter((id) => id !== versionId));
    setReviewing(null);
  };

  const onDrag = (event: DragEvent, delta: number) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepth.current += delta;
    setDragging(dragDepth.current > 0);
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    handleFiles(event.dataTransfer.files);
  };

  const deleteGroup = async () => {
    if (!deleting) return;
    try {
      await request("DELETE", `/document-groups/${deleting.id}`);
      setDeleting(null);
      await refreshGroups();
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  };

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragEnter={(event) => onDrag(event, 1)}
      onDragLeave={(event) => onDrag(event, -1)}
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDrop}
    >
      <PageHeader />
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[880px] px-4 pt-4 pb-16 sm:px-8 sm:pt-8">
          <div className="flex items-end justify-between gap-4">
            <div>
              <h1 className="text-[24px] font-semibold tracking-[-0.025em]">
                Documents
              </h1>
              <p className="mt-1 text-[14px] text-muted">
                Drop files anywhere on this page, or upload. PDF, DOCX, CSV, MD
                or TXT up to 25 MB.
              </p>
            </div>
            <Button
              variant="primary"
              busy={uploading > 0}
              onClick={() => inputRef.current?.click()}
              className="shrink-0"
            >
              {uploading === 0 && <Upload size={15} />}
              Upload
            </Button>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept={ACCEPTED_TYPES}
              className="hidden"
              onChange={(event) => {
                handleFiles(event.target.files);
                event.target.value = "";
              }}
            />
          </div>

          {groups === null ? (
            <div className="flex justify-center py-20 text-muted">
              <Spinner className="size-5" />
            </div>
          ) : groups.length === 0 ? (
            <EmptyState onUpload={() => inputRef.current?.click()} />
          ) : (
            <ul className="mt-8 border-t border-line">
              {groups.map((group) => (
                <DocumentRow
                  key={group.id}
                  group={group}
                  onReview={() => setReviewing(group)}
                  onDelete={() => setDeleting(group)}
                />
              ))}
            </ul>
          )}
        </div>
      </div>

      {dragging && (
        <div className="pointer-events-none absolute inset-3 z-10 flex items-center justify-center rounded-2xl border-2 border-link bg-link-soft animate-fade">
          <p className="rounded-lg bg-raised px-4 py-2 text-[14px] font-medium text-ink shadow-pop">
            Drop to upload
          </p>
        </div>
      )}

      <SameNameDialog
        file={conflict?.file ?? null}
        existing={conflict?.existing ?? null}
        onChoose={resolveConflict}
        onCancel={() => resolveConflict(null)}
      />
      <DuplicateDialog group={reviewed} onClose={closeReview} />
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={deleteGroup}
        title="Delete this document?"
        description={
          <>
            <span className="text-ink">{deleting?.name}</span> and all{" "}
            {deleting?.versions.length} of its versions will be erased,
            including the stored files. Past answers lose these citations.
          </>
        }
        confirmLabel="Delete document"
      />
    </div>
  );
}

function EmptyState({ onUpload }: { onUpload: () => void }) {
  return (
    <div className="mt-8 flex flex-col items-center border-t border-line py-20 text-center">
      <span className="flex size-11 items-center justify-center rounded-xl border border-line text-muted">
        <FileText size={20} />
      </span>
      <h2 className="mt-4 text-[16px] font-semibold">No documents yet</h2>
      <p className="mt-1.5 max-w-sm text-[14px] leading-relaxed text-muted">
        Upload a file to start asking questions. Every answer will point back to
        the page it came from.
      </p>
      <Button variant="primary" className="mt-6" onClick={onUpload}>
        <Upload size={15} />
        Upload a document
      </Button>
    </div>
  );
}

interface DocumentRowProps {
  group: DocumentGroup;
  onReview: () => void;
  onDelete: () => void;
}

function DocumentRow({ group, onReview, onDelete }: DocumentRowProps) {
  const router = useRouter();
  const latest = group.versions[0];
  const shown = group.activeVersion ?? latest;
  if (!latest || !shown) return null;

  const secondary =
    latest.status === "processing"
      ? `Processing v${latest.version}`
      : latest.status === "failed"
        ? (latest.errorMessage ?? "Processing failed")
        : documentFacts(shown);

  return (
    <li className="relative flex items-center gap-3 border-b border-line py-3 transition hover:bg-fill sm:-mx-3 sm:px-3">
      <span className="hidden size-9 shrink-0 items-center justify-center rounded-lg border border-line text-muted sm:flex">
        <FileText size={16} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          {/* The stretched pseudo-element makes the whole row open the document. */}
          <Link
            href={`/documents/${group.id}`}
            className="truncate text-[14.5px] font-medium text-ink after:absolute after:inset-0"
          >
            {group.name}
          </Link>
          <span className="shrink-0 font-mono text-[11.5px] text-muted">
            v{shown.version}
          </span>
          {group.possibleDuplicateOf && (
            <button
              type="button"
              onClick={onReview}
              className="relative z-10 shrink-0 rounded px-1.5 text-[12.5px] font-medium text-link hover:underline"
            >
              Review duplicate
            </button>
          )}
        </div>
        <div
          className={`mt-0.5 flex items-center gap-2 text-[13px] ${latest.status === "failed" ? "text-bad" : "text-muted"}`}
        >
          <StatusDot status={latest.status} />
          <span className="truncate">{secondary}</span>
        </div>
      </div>
      {latest.status === "processing" && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 -bottom-px h-[2px] overflow-hidden"
        >
          <span className="absolute inset-y-0 left-0 w-1/3 rounded-full bg-ink/50 animate-indeterminate motion-reduce:animate-none" />
        </span>
      )}
      <span className="hidden shrink-0 text-[13px] text-muted tabular-nums sm:block">
        {formatDate(latest.createdAt)}
      </span>
      <a
        href={documentViewUrl(shown.id)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Open ${group.name} in a new tab`}
        title="Open in new tab"
        className={`${iconButtonClass} relative z-10`}
      >
        <ExternalLink size={16} />
      </a>
      <div className="relative z-10">
        <Menu
          label="Document options"
          triggerClassName={iconButtonClass}
          trigger={<Ellipsis size={16} />}
          items={[
            ...(group.activeVersion?.status === "ready"
              ? [
                  {
                    label: "Ask about it",
                    icon: <MessageSquare size={15} />,
                    onSelect: () => router.push(`/chat?scope=${group.id}`),
                  },
                ]
              : []),
            {
              label: "Open details",
              icon: <FileText size={15} />,
              onSelect: () => router.push(`/documents/${group.id}`),
            },
            {
              label: "Delete",
              icon: <Trash2 size={15} />,
              danger: true,
              onSelect: onDelete,
            },
          ]}
        />
      </div>
    </li>
  );
}
