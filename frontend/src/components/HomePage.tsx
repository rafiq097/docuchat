"use client";

import { FileText } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { request } from "@/lib/api";
import { AuthDialog, type AuthMode } from "./AuthDialog";
import { Logo } from "./Logo";
import { Button } from "./ui/Button";

const steps = [
  {
    title: "Upload",
    text: "PDF, Word, CSV, Markdown or text. Tables are kept as tables, not flattened into noise.",
  },
  {
    title: "Ask",
    text: "Plain questions, scoped to every document or just the ones you pick.",
  },
  {
    title: "Verify",
    text: "Each claim links to the exact passage, file version and page it came from.",
  },
];

const promises = [
  {
    title: "Only your files",
    text: "Answers come from your active documents, never from general knowledge.",
  },
  {
    title: "Honest when unsure",
    text: "If the evidence is not there, it says so instead of guessing.",
  },
  {
    title: "Delete means gone",
    text: "Removing a document erases the file and every piece of it.",
  },
];

export function HomePage() {
  const router = useRouter();
  const params = useSearchParams();
  const requested = params.get("auth");
  const mode: AuthMode | null =
    requested === "login" || requested === "signup" ? requested : null;

  useEffect(() => {
    request("GET", "/auth/me").then(
      () => router.replace("/chat"),
      () => {},
    );
  }, [router]);

  const setMode = (next: AuthMode | null) =>
    router.replace(next ? `/?auth=${next}` : "/", { scroll: false });

  return (
    <div className="min-h-full overflow-x-hidden">
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
        <Logo />
        <nav className="flex items-center gap-1.5">
          <Button variant="ghost" onClick={() => setMode("login")}>
            Sign in
          </Button>
          <Button variant="primary" onClick={() => setMode("signup")}>
            Get started
          </Button>
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-5 sm:px-8">
        <section className="grid items-center gap-14 pt-14 pb-20 sm:pt-20 lg:grid-cols-[1fr_1.05fr] lg:gap-16 lg:pt-24">
          <div className="animate-rise">
            <p className="font-mono text-[12px] tracking-wide text-muted uppercase">
              Chat with your documents
            </p>
            <h1 className="mt-4 text-[40px] leading-[1.05] font-semibold tracking-[-0.035em] text-balance sm:text-[54px]">
              Answers you can check, down to the page.
            </h1>
            <p className="mt-5 max-w-[30rem] text-[16.5px] leading-relaxed text-muted">
              Upload contracts, reports or handbooks and ask in plain words.
              DocuChat answers only from your files and shows the exact passage
              behind every sentence.
            </p>
            <div className="mt-8 flex flex-wrap gap-2.5">
              <Button
                variant="primary"
                className="h-10 px-5"
                onClick={() => setMode("signup")}
              >
                Create free account
              </Button>
              <Button className="h-10 px-5" onClick={() => setMode("login")}>
                Sign in
              </Button>
            </div>
          </div>
          <ProductPreview />
        </section>

        <section className="grid gap-x-10 gap-y-8 border-t border-line py-14 sm:grid-cols-3">
          {steps.map((step, index) => (
            <div key={step.title}>
              <span className="font-mono text-[12px] text-muted tabular-nums">
                0{index + 1}
              </span>
              <h2 className="mt-2 text-[16px] font-semibold tracking-[-0.01em]">
                {step.title}
              </h2>
              <p className="mt-1.5 text-[14.5px] leading-relaxed text-muted">
                {step.text}
              </p>
            </div>
          ))}
        </section>

        <section className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-3">
          {promises.map((promise) => (
            <div key={promise.title} className="bg-canvas p-6">
              <h3 className="text-[15px] font-semibold tracking-[-0.01em]">
                {promise.title}
              </h3>
              <p className="mt-1.5 text-[14px] leading-relaxed text-muted">
                {promise.text}
              </p>
            </div>
          ))}
        </section>
      </main>

      <footer className="mx-auto mt-16 flex max-w-6xl items-center justify-between border-t border-line px-5 py-6 text-[13px] text-muted sm:px-8">
        <Logo withText={false} />
        <span>Answers grounded in your own files.</span>
      </footer>

      <AuthDialog mode={mode} onModeChange={setMode} />
    </div>
  );
}

/** Static mock built from the same visual language as the real chat view. */
function ProductPreview() {
  return (
    <div aria-hidden className="relative animate-fade select-none">
      <div className="overflow-hidden rounded-xl border border-line bg-canvas shadow-pop">
        <div className="flex h-10 items-center gap-2 border-b border-line bg-side px-4 text-[12.5px] text-muted">
          <span className="size-2 rounded-full bg-line" />
          <span className="size-2 rounded-full bg-line" />
          <span className="ml-2 truncate">Notice period for contractors</span>
        </div>
        <div className="grid sm:grid-cols-[1fr_200px]">
          <div className="space-y-5 p-5">
            <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-bubble px-3.5 py-2 text-[13.5px] text-ink">
              How much notice do contractors need to give?
            </div>
            <p className="text-[13.5px] leading-[1.7] text-ink-2">
              Contractors must give{" "}
              <strong className="font-semibold text-ink">
                30 days written notice
              </strong>{" "}
              <Chip n={1} active /> unless the statement of work sets a shorter
              period, which can be no less than 14 days <Chip n={2} />.
            </p>
          </div>
          <div className="hidden border-l border-line bg-side p-4 sm:block">
            <p className="font-mono text-[11px] text-muted">SOURCE 1</p>
            <p className="mt-2 flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
              <FileText size={13} className="shrink-0 text-muted" />
              <span className="truncate">vendor-policy.pdf</span>
            </p>
            <p className="mt-0.5 font-mono text-[11px] text-muted">
              v3, page 12
            </p>
            <p className="mt-3 rounded-lg bg-fill px-3 py-2.5 text-[12px] leading-relaxed text-ink-2">
              Either party may end the engagement with{" "}
              <span className="bg-link-soft text-ink">
                thirty (30) days written notice
              </span>{" "}
              to the other party.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function Chip({ n, active = false }: { n: number; active?: boolean }) {
  return (
    <span
      className={`inline-flex h-[18px] min-w-[18px] translate-y-[-1px] items-center justify-center rounded px-1 align-middle font-mono text-[11px] ${active ? "bg-link text-white" : "bg-link-soft text-link"}`}
    >
      {n}
    </span>
  );
}
