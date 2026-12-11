"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, IconButton } from "./Button";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  width?: string;
}

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = "sm:max-w-[420px]",
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className={`m-0 mt-auto w-full max-w-none rounded-t-2xl border border-line bg-raised p-0 text-ink shadow-pop backdrop:bg-overlay open:animate-rise sm:m-auto sm:rounded-xl ${width}`}
    >
      {open && (
        <div className="p-5 sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <h2 className="text-[16px] font-semibold tracking-[-0.01em]">
              {title}
            </h2>
            <IconButton
              label="Close"
              onClick={onClose}
              className="-mt-1.5 -mr-2"
            >
              <X size={16} />
            </IconButton>
          </div>
          {description && (
            <div className="mt-1.5 text-[14px] leading-relaxed text-muted">
              {description}
            </div>
          )}
          {children && <div className="mt-5">{children}</div>}
          {footer && (
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              {footer}
            </div>
          )}
        </div>
      )}
    </dialog>
  );
}

interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  confirmWord?: string;
}

/** Destructive confirmation. With confirmWord set, the user must type it before the button enables. */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel,
  confirmWord,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");

  const close = () => {
    setTyped("");
    onClose();
  };

  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
      setTyped("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="danger"
            busy={busy}
            disabled={confirmWord !== undefined && typed !== confirmWord}
            onClick={confirm}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {confirmWord && (
        <label className="block text-[13px] text-muted">
          Type <span className="font-mono text-ink">{confirmWord}</span> to
          confirm
          <input
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            autoComplete="off"
            className="mt-2 h-10 w-full rounded-lg border border-line bg-canvas px-3 font-mono text-[14px] text-ink outline-none focus:border-ink/40"
          />
        </label>
      )}
    </Dialog>
  );
}
