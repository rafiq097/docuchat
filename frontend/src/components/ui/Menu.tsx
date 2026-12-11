"use client";

import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
}

interface MenuProps {
  label: string;
  triggerClassName: string;
  trigger: ReactNode;
  items: MenuItem[];
  header?: ReactNode;
  title?: string;
}

const MENU_WIDTH = 220;
// Below this much free space under the trigger, the menu opens upward.
const MIN_ROOM_BELOW = 240;

/** Positioned with fixed coordinates so scroll containers never clip it. */
export function Menu({ label, triggerClassName, trigger, items, header, title }: MenuProps) {
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number } | null>(null);

  const anchorRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!position)
      return;
    const close = () => setPosition(null);
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !anchorRef.current?.contains(target))
        close();
    };
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && close();
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [position]);

  const toggle = (event: MouseEvent<HTMLButtonElement>) => {
    if (position) {
      setPosition(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8));
    const roomBelow = window.innerHeight - rect.bottom;
    setPosition(roomBelow > MIN_ROOM_BELOW ? { left, top: rect.bottom + 4 } : { left, bottom: window.innerHeight - rect.top + 4 });
  };

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={position !== null}
        title={title ?? label}
        onClick={toggle}
        className={triggerClassName}
      >
        {trigger}
      </button>
      {position && (
        <div
          ref={menuRef}
          role="menu"
          style={{ ...position, width: MENU_WIDTH }}
          className="fixed z-50 rounded-lg border border-line bg-raised p-1 shadow-pop animate-pop"
        >
          {header}
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setPosition(null);
                item.onSelect();
              }}
              className={`flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13.5px] transition hover:bg-fill ${item.danger ? "text-bad" : "text-ink-2 hover:text-ink"}`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
