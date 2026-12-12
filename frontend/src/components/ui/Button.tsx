import type { ButtonHTMLAttributes } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger";

const variants: Record<Variant, string> = {
  primary: "bg-primary text-on-primary hover:opacity-90",
  secondary: "border border-line bg-raised text-ink hover:bg-fill",
  ghost: "text-ink-2 hover:bg-fill hover:text-ink",
  danger: "bg-bad text-white hover:opacity-90",
};

export const iconButtonClass =
  "inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted transition hover:bg-fill hover:text-ink disabled:pointer-events-none disabled:opacity-30";

/** Button look for links that should match Button, such as ones opening a new tab. */
export const buttonClass = (variant: Variant = "secondary") =>
  `inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3.5 text-[13.5px] font-medium whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]}`;

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  busy?: boolean;
}

export function Button({
  variant = "secondary",
  busy = false,
  className = "",
  children,
  disabled,
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled || busy}
      className={`${buttonClass(variant)} ${className}`}
      {...props}
    >
      {busy && <Spinner />}
      {children}
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
}

export function IconButton({
  label,
  className = "",
  children,
  ...props
}: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`${iconButtonClass} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function Spinner({ className = "size-3.5" }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={`inline-block animate-spin rounded-full border-[1.5px] border-current border-r-transparent ${className}`}
    />
  );
}
