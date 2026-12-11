"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { errorMessage, request } from "@/lib/api";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";

export type AuthMode = "login" | "signup";

interface AuthDialogProps {
  mode: AuthMode | null;
  onModeChange: (mode: AuthMode | null) => void;
}

const inputClass =
  "mt-1.5 h-10 w-full rounded-lg border border-line bg-canvas px-3 text-[14px] text-ink outline-none transition placeholder:text-muted/70 focus:border-ink/40";

export function AuthDialog({ mode, onModeChange }: AuthDialogProps) {
  const router = useRouter();
  const isSignup = mode === "signup";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const switchMode = (next: AuthMode) => {
    setError(null);
    onModeChange(next);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await request("POST", isSignup ? "/auth/signup" : "/auth/login", { email, password });
      router.replace("/chat");
    } catch (failure) {
      setError(errorMessage(failure));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={mode !== null}
      onClose={() => onModeChange(null)}
      title={isSignup ? "Create your account" : "Welcome back"}
      description={
        isSignup
          ? "Your documents stay private to your account."
          : "Sign in to continue to your documents."
      }
      width="sm:max-w-[400px]"
    >
      <form onSubmit={submit} className="space-y-4">
        <label className="block text-[13px] font-medium text-ink-2">
          Email
          <input
            type="email"
            required
            autoFocus
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={inputClass}
          />
        </label>
        <label className="block text-[13px] font-medium text-ink-2">
          Password
          <input
            type="password"
            required
            minLength={isSignup ? 8 : 1}
            maxLength={72}
            autoComplete={isSignup ? "new-password" : "current-password"}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className={inputClass}
          />
          {isSignup && (
            <span className="mt-1.5 block text-[12.5px] font-normal text-muted">
              At least 8 characters.
            </span>
          )}
        </label>
        {error && (
          <p role="alert" className="text-[13px] text-bad">
            {error}
          </p>
        )}
        <Button
          type="submit"
          variant="primary"
          busy={busy}
          className="h-10 w-full"
        >
          {isSignup ? "Create account" : "Sign in"}
        </Button>
      </form>
      <p className="mt-5 text-center text-[13px] text-muted">
        {isSignup ? "Already have an account? " : "New to DocuChat? "}
        <button
          type="button"
          onClick={() => switchMode(isSignup ? "login" : "signup")}
          className="font-medium text-ink underline-offset-4 hover:underline"
        >
          {isSignup ? "Sign in" : "Create an account"}
        </button>
      </p>
    </Dialog>
  );
}
