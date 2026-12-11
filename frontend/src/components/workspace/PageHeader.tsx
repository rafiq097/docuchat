"use client";

import { Menu as MenuIcon } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton } from "../ui/Button";
import { useWorkspace } from "./WorkspaceContext";

export function PageHeader({
  title,
  children,
}: {
  title?: ReactNode;
  children?: ReactNode;
}) {
  const { openMobileNav } = useWorkspace();
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 px-3 sm:px-4">
      <IconButton
        label="Open menu"
        onClick={openMobileNav}
        className="lg:hidden"
      >
        <MenuIcon size={18} />
      </IconButton>
      <div className="min-w-0 flex-1 truncate text-[14px] font-medium text-ink-2">
        {title}
      </div>
      {children}
    </header>
  );
}
