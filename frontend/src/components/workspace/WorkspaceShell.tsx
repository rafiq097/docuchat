"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError, request } from "@/lib/api";
import type { DocumentGroup, Thread, User } from "@/lib/types";
import { Spinner } from "../ui/Button";
import { EvidencePanel } from "./EvidencePanel";
import { Sidebar } from "./Sidebar";
import { WorkspaceContext, type Evidence, type Workspace } from "./WorkspaceContext";

const PROCESSING_POLL_MS = 2000;

export function WorkspaceShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();

  const [user, setUser] = useState<User | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [groups, setGroups] = useState<DocumentGroup[] | null>(null);
  // Opening sources collapses the sidebar; closing restores whatever it was before.
  const [evidenceState, setEvidenceState] = useState<{ evidence: Evidence; sidebarBefore: boolean } | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [lastPathname, setLastPathname] = useState(pathname);

  const processing = groups?.some((group) => group.versions.some((version) => version.status === "processing")) ?? false;

  // Declared before the effects because their dependency lists read these during render.
  const refreshThreads = useCallback(async () => {
    setThreads((await request<{ threads: Thread[] }>("GET", "/chats")).threads);
  }, []);

  const refreshGroups = useCallback(async () => {
    setGroups((await request<{ groups: DocumentGroup[] }>("GET", "/documents")).groups);
  }, []);

  useEffect(() => {
    request<{ user: User }>("GET", "/auth/me").then(
      ({ user: signedIn }) => {
        setUser(signedIn);
        refreshThreads().catch(() => {});
        refreshGroups().catch(() => {});
      },
      (error: unknown) => {
        if (error instanceof ApiError && error.status === 401)
          router.replace("/?auth=login");
      },
    );
  }, [router, refreshThreads, refreshGroups]);

  useEffect(() => {
    if (!processing)
      return;
    const timer = setInterval(() => refreshGroups().catch(() => {}), PROCESSING_POLL_MS);
    return () => clearInterval(timer);
  }, [processing, refreshGroups]);

  const closeEvidence = useCallback(() => {
    if (!evidenceState)
      return;
    setSidebarOpen(evidenceState.sidebarBefore);
    setEvidenceState(null);
  }, [evidenceState]);

  const openEvidence = useCallback(
    (next: Evidence) => {
      setEvidenceState((current) => ({ evidence: next, sidebarBefore: current?.sidebarBefore ?? sidebarOpen }));
      setSidebarOpen(false);
    },
    [sidebarOpen],
  );

  const workspace = useMemo<Workspace | null>(
    () =>
      user && {
        user,
        threads,
        refreshThreads,
        groups,
        refreshGroups,
        evidence: evidenceState?.evidence ?? null,
        openEvidence,
        closeEvidence,
        sidebarOpen,
        toggleSidebar: () => setSidebarOpen((open) => !open),
        openMobileNav: () => setMobileNavOpen(true),
      },
    [user, threads, refreshThreads, groups, refreshGroups, evidenceState, openEvidence, closeEvidence, sidebarOpen],
  );

  // Route change: close the mobile drawer and the sources panel.
  if (pathname !== lastPathname) {
    setLastPathname(pathname);
    setMobileNavOpen(false);
    closeEvidence();
  }

  if (!workspace) {
    return (
      <div className="flex h-full items-center justify-center text-muted">
        <Spinner className="size-5" />
      </div>
    );
  }

  return (
    <WorkspaceContext.Provider value={workspace}>
      <div className="flex h-dvh overflow-hidden">
        {mobileNavOpen && <div className="fixed inset-0 z-30 bg-overlay animate-fade lg:hidden" onClick={() => setMobileNavOpen(false)} />}
        <Sidebar mobileOpen={mobileNavOpen} onMobileClose={() => setMobileNavOpen(false)} />
        <main className="relative flex min-w-0 flex-1 flex-col">{children}</main>
        {evidenceState && <EvidencePanel />}
      </div>
    </WorkspaceContext.Provider>
  );
}
