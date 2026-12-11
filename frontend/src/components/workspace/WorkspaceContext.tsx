"use client";

import { createContext, useContext } from "react";
import type { Citation, DocumentGroup, Thread, User } from "@/lib/types";

export interface Evidence {
  citations: Citation[];
  active: number;
}

export interface Workspace {
  user: User;
  threads: Thread[];
  refreshThreads: () => Promise<void>;
  groups: DocumentGroup[] | null;
  refreshGroups: () => Promise<void>;
  evidence: Evidence | null;
  openEvidence: (evidence: Evidence) => void;
  closeEvidence: () => void;
  sidebarOpen: boolean;
  toggleSidebar: () => void;
  openMobileNav: () => void;
}

export const WorkspaceContext = createContext<Workspace | null>(null);

export function useWorkspace(): Workspace {
  const workspace = useContext(WorkspaceContext);
  if (!workspace)
    throw new Error("useWorkspace must be used inside the workspace layout");
  return workspace;
}
