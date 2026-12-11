"use client";

import { ArrowUp, Check, Library } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { DocumentGroup } from "@/lib/types";
import { useWorkspace } from "../workspace/WorkspaceContext";

interface ComposerProps {
  /** Resolves false when sending failed, so the question is put back for another try. */
  onSend: (question: string) => Promise<boolean>;
  busy: boolean;
  scope: string[];
  onScopeChange: (scope: string[]) => void;
  placeholder?: string;
}

const MAX_HEIGHT = 220;

export function Composer({ onSend, busy, scope, onScopeChange, placeholder = "Ask about your documents" }: ComposerProps) {
  const [text, setText] = useState("");

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const canSend = text.trim().length > 0 && !busy;

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea)
      return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, MAX_HEIGHT)}px`;
  }, [text]);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!canSend)
      return;
    const question = text.trim();
    setText("");
    if (!(await onSend(question)))
      setText((current) => current || question);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <form
      onSubmit={submit}
      className="rounded-2xl border border-line bg-raised shadow-[0_1px_2px_rgb(0_0_0/0.04)] transition focus-within:border-ink/25"
    >
      <textarea
        ref={textareaRef}
        rows={1}
        value={text}
        maxLength={2000}
        autoFocus
        placeholder={placeholder}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        className="block w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-[15px] leading-relaxed text-ink outline-none placeholder:text-muted"
      />
      <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5">
        <ScopePicker scope={scope} onScopeChange={onScopeChange} />
        <button
          type="submit"
          aria-label="Send"
          disabled={!canSend}
          className="flex size-8 items-center justify-center rounded-lg bg-primary text-on-primary transition hover:opacity-90 disabled:opacity-25"
        >
          <ArrowUp size={17} strokeWidth={2.2} />
        </button>
      </div>
    </form>
  );
}

function ScopePicker({ scope, onScopeChange }: { scope: string[]; onScopeChange: (scope: string[]) => void }) {
  const { groups } = useWorkspace();
  const ready = (groups ?? []).filter((group) => group.activeVersion?.status === "ready");
  const selectedName = scope.length === 1 ? ready.find((group) => group.id === scope[0])?.name : undefined;
  const label = scope.length === 0 ? "All documents" : (selectedName ?? `${scope.length} documents`);

  const [open, setOpen] = useState(false);

  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open)
      return;
    const onPointer = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node))
        setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  const toggle = (group: DocumentGroup) =>
    onScopeChange(scope.includes(group.id) ? scope.filter((id) => id !== group.id) : [...scope, group.id]);

  return (
    <div ref={wrapperRef} className="relative min-w-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className={`flex h-8 max-w-[240px] items-center gap-1.5 rounded-lg px-2.5 text-[13px] transition hover:bg-fill ${scope.length ? "text-ink" : "text-muted"}`}
      >
        <Library size={15} className="shrink-0" />
        <span className="truncate">{label}</span>
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-20 mb-2 w-[300px] max-w-[calc(100vw-48px)] rounded-xl border border-line bg-raised p-1.5 shadow-pop animate-pop">
          <p className="px-2.5 pt-1.5 pb-2 text-[12.5px] text-muted">Answer from</p>
          <ScopeOption label="All documents" checked={scope.length === 0} onClick={() => onScopeChange([])} />
          {ready.length > 0 && <div className="my-1 h-px bg-line" />}
          <div className="max-h-64 overflow-y-auto">
            {ready.map((group) => (
              <ScopeOption key={group.id} label={group.name} checked={scope.includes(group.id)} onClick={() => toggle(group)} />
            ))}
          </div>
          {ready.length === 0 && <p className="px-2.5 py-2 text-[13px] text-muted">No ready documents yet.</p>}
        </div>
      )}
    </div>
  );
}

function ScopeOption({ label, checked, onClick }: { label: string; checked: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={checked}
      onClick={onClick}
      className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13.5px] text-ink-2 transition hover:bg-fill hover:text-ink"
    >
      <span className={`flex size-4 shrink-0 items-center justify-center rounded border ${checked ? "border-primary bg-primary text-on-primary" : "border-line"}`}>
        {checked && <Check size={11} strokeWidth={3} />}
      </span>
      <span className="truncate">{label}</span>
    </button>
  );
}
