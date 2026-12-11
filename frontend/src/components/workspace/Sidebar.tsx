"use client";

import { ChevronsUpDown, Ellipsis, Files, LogOut, Moon, PanelLeft, SquarePen, Sun, Trash2, UserX, X } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { errorMessage, request } from "@/lib/api";
import type { Thread } from "@/lib/types";
import { Logo } from "../Logo";
import { IconButton, iconButtonClass } from "../ui/Button";
import { ConfirmDialog } from "../ui/Dialog";
import { Menu } from "../ui/Menu";
import { useToast } from "../ui/Toast";
import { useWorkspace } from "./WorkspaceContext";

interface SidebarProps {
  mobileOpen: boolean;
  onMobileClose: () => void;
}

export function Sidebar({ mobileOpen, onMobileClose }: SidebarProps) {
  const { sidebarOpen, toggleSidebar, threads, groups } = useWorkspace();
  const pathname = usePathname();
  const collapsed = !sidebarOpen;
  // Labels hide only on desktop; the mobile drawer is always full width.
  const label = collapsed ? "lg:hidden" : "";

  return (
    <aside
      className={`fixed inset-y-0 left-0 z-40 flex w-[272px] flex-col border-r border-line bg-side transition-[transform,width] duration-200 ease-out lg:static lg:z-auto lg:translate-x-0 ${mobileOpen ? "translate-x-0" : "-translate-x-full"} ${collapsed ? "lg:w-[60px]" : "lg:w-[256px]"}`}
    >
      <div className={`flex h-12 shrink-0 items-center px-3 ${collapsed ? "lg:justify-center lg:px-0" : "justify-between"}`}>
        <Link href="/chat" className={`ml-1 ${label}`}>
          <Logo />
        </Link>
        {/* Wrapped because IconButton's own inline-flex would override a plain "hidden" class. */}
        <div className="hidden lg:block">
          <IconButton label={collapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={toggleSidebar}>
            <PanelLeft size={17} />
          </IconButton>
        </div>
        <IconButton label="Close menu" onClick={onMobileClose} className="lg:hidden">
          <X size={18} />
        </IconButton>
      </div>

      <nav className={`flex flex-col gap-0.5 px-2 pt-1 ${collapsed ? "lg:items-center" : ""}`}>
        <NavItem href="/chat" icon={<SquarePen size={16} />} active={pathname === "/chat"} collapsed={collapsed} label="New chat" />
        <NavItem
          href="/documents"
          icon={<Files size={16} />}
          active={pathname.startsWith("/documents")}
          collapsed={collapsed}
          label="Documents"
          count={groups?.length}
        />
      </nav>

      <div className={`mt-5 min-h-0 flex-1 overflow-y-auto px-2 pb-3 ${label}`}>
        {threads.length > 0 && <p className="px-2.5 pb-1.5 text-[12px] font-medium text-muted">Recent</p>}
        <ul className="flex flex-col gap-px">
          {threads.map((thread) => (
            <ThreadItem key={thread.id} thread={thread} />
          ))}
        </ul>
      </div>
      {collapsed && <div className="hidden flex-1 lg:block" />}

      <AccountMenu collapsed={collapsed} />
    </aside>
  );
}

interface NavItemProps {
  href: string;
  icon: ReactNode;
  label: string;
  active: boolean;
  collapsed: boolean;
  count?: number;
}

function NavItem({ href, icon, label, active, collapsed, count }: NavItemProps) {
  return (
    <Link
      href={href}
      title={collapsed ? label : undefined}
      className={`flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[14px] transition ${active ? "bg-fill-2 text-ink" : "text-ink-2 hover:bg-fill hover:text-ink"} ${collapsed ? "lg:w-9 lg:justify-center lg:px-0" : ""}`}
    >
      <span className="shrink-0 text-muted">{icon}</span>
      <span className={`flex-1 truncate ${collapsed ? "lg:hidden" : ""}`}>{label}</span>
      {count !== undefined && count > 0 && (
        <span className={`font-mono text-[11.5px] text-muted tabular-nums ${collapsed ? "lg:hidden" : ""}`}>{count}</span>
      )}
    </Link>
  );
}

function ThreadItem({ thread }: { thread: Thread }) {
  const { refreshThreads } = useWorkspace();
  const params = useParams<{ threadId?: string }>();
  const router = useRouter();
  const notify = useToast();
  const active = params.threadId === thread.id;

  const [confirming, setConfirming] = useState(false);

  const remove = async () => {
    try {
      await request("DELETE", `/chats/${thread.id}`);
      setConfirming(false);
      if (active)
        router.replace("/chat");
      await refreshThreads();
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  };

  return (
    <li className={`group relative flex h-9 items-center rounded-md transition ${active ? "bg-fill-2" : "hover:bg-fill"}`}>
      <Link href={`/chat/${thread.id}`} className={`min-w-0 flex-1 truncate py-2 pr-9 pl-2.5 text-[14px] ${active ? "text-ink" : "text-ink-2"}`}>
        {thread.title}
      </Link>
      <div className={`absolute right-0.5 ${active ? "" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100 max-lg:opacity-100"}`}>
        <Menu
          label="Chat options"
          triggerClassName={`${iconButtonClass} size-7`}
          trigger={<Ellipsis size={15} />}
          items={[{ label: "Delete chat", icon: <Trash2 size={15} />, danger: true, onSelect: () => setConfirming(true) }]}
        />
      </div>
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={remove}
        title="Delete this chat?"
        description={
          <>
            The conversation <span className="text-ink">{thread.title}</span> and its citations will be permanently deleted.
          </>
        }
        confirmLabel="Delete chat"
      />
    </li>
  );
}

function AccountMenu({ collapsed }: { collapsed: boolean }) {
  const { user } = useWorkspace();
  const router = useRouter();
  const notify = useToast();
  const initial = user.email.charAt(0).toUpperCase();

  const [deleting, setDeleting] = useState(false);
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === "dark");

  const toggleTheme = () => {
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("theme", next);
    setDark(!dark);
  };

  const signOut = async () => {
    await request("POST", "/auth/logout").catch(() => {});
    router.replace("/");
  };

  const deleteAccount = async () => {
    try {
      await request("DELETE", "/auth/account");
      router.replace("/");
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  };

  return (
    <div className={`shrink-0 border-t border-line p-2 ${collapsed ? "lg:flex lg:justify-center" : ""}`}>
      <Menu
        label="Account menu"
        title={user.email}
        triggerClassName={`flex h-10 w-full items-center gap-2.5 rounded-md px-2 text-left transition hover:bg-fill ${collapsed ? "lg:w-10 lg:justify-center lg:px-0" : ""}`}
        trigger={
          <>
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-[11.5px] font-semibold text-on-primary">
              {initial}
            </span>
            <span className={`min-w-0 flex-1 truncate text-[13.5px] text-ink-2 ${collapsed ? "lg:hidden" : ""}`}>{user.email}</span>
            <ChevronsUpDown size={15} className={`shrink-0 text-muted ${collapsed ? "lg:hidden" : ""}`} />
          </>
        }
        header={<p className="truncate px-2.5 pt-1.5 pb-2 text-[12.5px] text-muted">{user.email}</p>}
        items={[
          { label: dark ? "Light theme" : "Dark theme", icon: dark ? <Sun size={15} /> : <Moon size={15} />, onSelect: toggleTheme },
          { label: "Sign out", icon: <LogOut size={15} />, onSelect: signOut },
          { label: "Delete account", icon: <UserX size={15} />, danger: true, onSelect: () => setDeleting(true) },
        ]}
      />
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        onConfirm={deleteAccount}
        title="Delete your account?"
        description="Your account, every uploaded file and all chats will be permanently erased. This cannot be undone."
        confirmLabel="Delete account"
        confirmWord="DELETE"
      />
    </div>
  );
}
