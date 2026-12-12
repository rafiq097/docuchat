"use client";

import {
  ChevronLeft,
  Ellipsis,
  ExternalLink,
  MessageSquare,
  ShieldAlert,
  Trash2,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useRef, useState, type ReactNode } from "react";
import { documentViewUrl, errorMessage, request } from "@/lib/api";
import { documentFacts, formatDate, plural } from "@/lib/format";
import type { DocumentGroup, DocumentVersion } from "@/lib/types";
import {
  Button,
  buttonClass,
  IconButton,
  iconButtonClass,
  Spinner,
} from "../ui/Button";
import { ConfirmDialog } from "../ui/Dialog";
import { Menu } from "../ui/Menu";
import { useToast } from "../ui/Toast";
import { PageHeader } from "../workspace/PageHeader";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { ACCEPTED_TYPES } from "./DocumentsView";
import { StatusDot } from "./StatusDot";

const backLink = (
  <Link
    href="/documents"
    className="inline-flex items-center gap-1 text-muted transition hover:text-ink"
  >
    <ChevronLeft size={16} />
    Documents
  </Link>
);

/**
 * File names like "Brightline_Services_Agreement.pdf" have no spaces, so the browser would split them at an
 * arbitrary letter. A <wbr> after each "_", "-" or "." lets long names wrap at those natural points instead.
 */
function withBreakPoints(name: string) {
  return name.split(/(?<=[_.-])/).map((part, index) => (
    <Fragment key={index}>
      {part}
      <wbr />
    </Fragment>
  ));
}

export function DocumentDetail({ groupId }: { groupId: string }) {
  const { groups } = useWorkspace();
  const group = groups?.find((item) => item.id === groupId);

  if (groups === null) {
    return (
      <>
        <PageHeader title={backLink} />
        <div className="flex flex-1 justify-center pt-20 text-muted">
          <Spinner className="size-5" />
        </div>
      </>
    );
  }

  if (!group) {
    return (
      <>
        <PageHeader title={backLink} />
        <div className="flex flex-1 flex-col items-center pt-24 text-center">
          <h1 className="text-[16px] font-semibold">Document not found</h1>
          <p className="mt-1.5 text-[14px] text-muted">
            It may have been deleted.
          </p>
        </div>
      </>
    );
  }

  return <GroupDetail group={group} />;
}

function versionLabel(version: DocumentVersion): string {
  if (version.isActive) return "Current";
  if (version.status === "ready") return "Previous";
  return version.status === "processing" ? "Processing" : "Failed";
}

function GroupDetail({ group }: { group: DocumentGroup }) {
  const { refreshGroups } = useWorkspace();
  const router = useRouter();
  const notify = useToast();
  const current = group.activeVersion ?? group.versions[0];
  const canAsk = group.activeVersion?.status === "ready";

  const [uploading, setUploading] = useState(false);
  const [deletingGroup, setDeletingGroup] = useState(false);
  const [deletingVersion, setDeletingVersion] =
    useState<DocumentVersion | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);

  const uploadVersion = async (file: File) => {
    setUploading(true);
    try {
      const form = new FormData();
      form.append("groupId", group.id);
      form.append("file", file);
      await request("POST", "/documents/upload", form);
      await refreshGroups();
      notify("New version is processing. It becomes current once ready.");
    } catch (error) {
      notify(errorMessage(error), "error");
    } finally {
      setUploading(false);
    }
  };

  const deleteGroup = async () => {
    try {
      await request("DELETE", `/document-groups/${group.id}`);
      router.replace("/documents");
      await refreshGroups();
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  };

  const deleteVersion = async () => {
    if (!deletingVersion) return;
    try {
      await request("DELETE", `/documents/${deletingVersion.id}`);
      setDeletingVersion(null);
      if (group.versions.length === 1) router.replace("/documents");
      await refreshGroups();
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  };

  return (
    <>
      <PageHeader title={backLink} />
      <div className="flex-1 overflow-y-auto">
        <article className="mx-auto w-full max-w-[760px] px-4 pt-4 pb-20 sm:px-8 sm:pt-8">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <h1 className="text-[24px] leading-tight font-semibold tracking-[-0.025em] break-words">
                {withBreakPoints(group.name)}
              </h1>
              {current && (
                <p className="mt-2 flex items-center gap-2 text-[13.5px] text-muted">
                  <StatusDot status={current.status} />
                  <span className="font-mono text-[12px]">
                    v{current.version}
                  </span>
                  <span>{documentFacts(current)}</span>
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {canAsk && (
                <Button
                  variant="primary"
                  onClick={() => router.push(`/chat?scope=${group.id}`)}
                >
                  <MessageSquare size={15} />
                  Ask about it
                </Button>
              )}
              {current && (
                <a
                  href={documentViewUrl(current.id)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonClass()}
                >
                  <ExternalLink size={15} />
                  Open
                </a>
              )}
              <Button
                busy={uploading}
                onClick={() => inputRef.current?.click()}
              >
                {!uploading && <Upload size={15} />}
                New version
              </Button>
              <Menu
                label="More actions"
                triggerClassName={`${iconButtonClass} size-9 border border-line`}
                trigger={<Ellipsis size={16} />}
                items={[
                  {
                    label: "Delete document",
                    icon: <Trash2 size={15} />,
                    danger: true,
                    onSelect: () => setDeletingGroup(true),
                  },
                ]}
              />
              <input
                ref={inputRef}
                type="file"
                accept={ACCEPTED_TYPES}
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) uploadVersion(file);
                  event.target.value = "";
                }}
              />
            </div>
          </div>

          {current?.hasInjectionWarning && (
            <div className="mt-8 flex gap-3 rounded-lg border border-busy/40 bg-busy/5 px-4 py-3.5">
              <ShieldAlert size={18} className="mt-0.5 shrink-0 text-busy" />
              <div className="text-[14px] leading-relaxed">
                <p className="font-medium text-ink">
                  This file contains text that tries to give instructions
                </p>
                <p className="mt-1 text-ink-2">
                  {current.injectionNotes ??
                    "Parts of it read like commands aimed at an AI."}{" "}
                  DocuChat treats it as plain content and never follows it.
                </p>
              </div>
            </div>
          )}

          {current?.status === "failed" && (
            <p className="mt-8 rounded-lg bg-bad/10 px-4 py-3 text-[14px] text-bad">
              {current.errorMessage ?? "This file could not be processed."}
            </p>
          )}

          <Section title="Summary">
            {current?.summary ? (
              <p className="text-[15px] leading-[1.7] text-ink-2">
                {current.summary}
              </p>
            ) : (
              <p className="text-[14px] text-muted">
                {current?.status === "processing"
                  ? "Available once processing finishes."
                  : "No summary available."}
              </p>
            )}
          </Section>

          {current && current.detectedTopics.length > 0 && (
            <Section title="Topics">
              <ul className="flex flex-wrap gap-1.5">
                {current.detectedTopics.map((topic) => (
                  <li
                    key={topic}
                    className="rounded-md bg-fill px-2.5 py-1 text-[13px] text-ink-2"
                  >
                    {topic}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Section
            title={`History, ${plural(group.versions.length, "version")}`}
          >
            <ul className="-mt-1">
              {group.versions.map((version) => (
                <li
                  key={version.id}
                  className="flex items-center gap-3 border-b border-line py-3 last:border-b-0"
                >
                  <span className="w-8 shrink-0 font-mono text-[12.5px] text-muted">
                    v{version.version}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] text-ink">
                      {version.filename}
                    </p>
                    <p className="mt-0.5 flex items-center gap-2 text-[12.5px] text-muted">
                      <StatusDot status={version.status} />
                      {versionLabel(version)}
                      <span className="tabular-nums">
                        {formatDate(version.createdAt)}
                      </span>
                    </p>
                  </div>
                  <a
                    href={documentViewUrl(version.id)}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open version ${version.version}`}
                    title="Open in new tab"
                    className={iconButtonClass}
                  >
                    <ExternalLink size={15} />
                  </a>
                  <IconButton
                    label={`Delete version ${version.version}`}
                    onClick={() => setDeletingVersion(version)}
                  >
                    <Trash2 size={15} />
                  </IconButton>
                </li>
              ))}
            </ul>
          </Section>
        </article>
      </div>

      <ConfirmDialog
        open={deletingGroup}
        onClose={() => setDeletingGroup(false)}
        onConfirm={deleteGroup}
        title="Delete this document?"
        description={
          <>
            <span className="text-ink">{group.name}</span> and all{" "}
            {plural(group.versions.length, "version")} will be erased, including
            the stored files.
          </>
        }
        confirmLabel="Delete document"
      />
      <ConfirmDialog
        open={deletingVersion !== null}
        onClose={() => setDeletingVersion(null)}
        onConfirm={deleteVersion}
        title={`Delete version ${deletingVersion?.version ?? ""}?`}
        description={
          deletingVersion?.isActive && group.versions.length > 1
            ? "This is the current version. The newest remaining ready version takes its place."
            : "The file and its indexed content will be permanently erased."
        }
        confirmLabel="Delete version"
      />
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="mb-3 text-[12.5px] font-medium text-muted">{title}</h2>
      {children}
    </section>
  );
}
