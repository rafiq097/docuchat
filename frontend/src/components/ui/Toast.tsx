"use client";

import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";

interface ToastItem {
  id: number;
  text: string;
  tone: "neutral" | "error";
}

type Notify = (text: string, tone?: ToastItem["tone"]) => void;

const ToastContext = createContext<Notify>(() => {});

let nextId = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback<Notify>((text, tone = "neutral") => {
    const id = ++nextId;
    setToasts((current) => [...current.slice(-2), { id, text, tone }]);
    setTimeout(
      () => setToasts((current) => current.filter((toast) => toast.id !== id)),
      4500,
    );
  }, []);

  return (
    <ToastContext.Provider value={notify}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-5 z-[60] flex flex-col items-center gap-2 px-4"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className="pointer-events-auto flex max-w-md items-center gap-2.5 rounded-lg bg-primary px-3.5 py-2.5 text-[13.5px] text-on-primary shadow-pop animate-rise"
          >
            {toast.tone === "error" && (
              <span className="size-1.5 shrink-0 rounded-full bg-bad" />
            )}
            {toast.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
