export function Logo({ withText = true }: { withText?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 text-ink">
      <svg
        width="20"
        height="20"
        viewBox="0 0 20 20"
        aria-hidden
        className="shrink-0"
      >
        <rect width="20" height="20" rx="5" fill="currentColor" />
        <path
          d="M6 6.5h8M6 10h8M6 13.5h4.5"
          stroke="var(--canvas)"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
      {withText && (
        <span className="text-[15px] font-semibold tracking-[-0.02em]">
          DocuChat
        </span>
      )}
    </span>
  );
}
