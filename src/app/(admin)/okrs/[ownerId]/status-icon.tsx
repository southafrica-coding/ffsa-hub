import type { OkrStatus } from "@/types/okrs";

/**
 * The five status marks from the mockups. Shape carries the meaning as well as
 * colour (filled square, arrow, half disc, dashed ring, octagon), so the board
 * still reads in greyscale and for colour-blind readers.
 */
export function StatusIcon({ status, size = 18 }: { status: OkrStatus; size?: number }) {
  const common = { width: size, height: size, viewBox: "0 0 18 18", "aria-hidden": true as const, focusable: false as const };
  switch (status) {
    case "complete":
      return (
        <svg {...common}>
          <rect x="1" y="1" width="16" height="16" fill="var(--o-green)" />
          <path d="M5 9.2l2.6 2.6L13 6.4" stroke="#fff" strokeWidth="2" fill="none" />
        </svg>
      );
    case "moving_forward":
      return (
        <svg {...common}>
          <circle cx="9" cy="9" r="8" fill="none" stroke="var(--o-green)" strokeWidth="2" />
          <path d="M6 12l6-6M7.5 6H12v4.5" stroke="var(--o-green)" strokeWidth="2" fill="none" />
        </svg>
      );
    case "in_progress":
      return (
        <svg {...common}>
          <circle cx="9" cy="9" r="7.5" fill="none" stroke="var(--o-ink)" strokeWidth="2" />
          <path d="M9 3.5a5.5 5.5 0 010 11z" fill="var(--o-ink)" />
        </svg>
      );
    case "stuck":
      return (
        <svg {...common}>
          <path d="M6 1h6l5 5v6l-5 5H6l-5-5V6z" fill="var(--o-red)" />
          <path d="M9 4.8v5" stroke="#fff" strokeWidth="2" />
          <circle cx="9" cy="12.8" r="1.2" fill="#fff" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="9" cy="9" r="7.5" fill="none" stroke="var(--o-rule-strong)" strokeWidth="2" strokeDasharray="3 2.4" />
        </svg>
      );
  }
}

export function Chevron({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden focusable={false}>
      <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.8" fill="none" />
    </svg>
  );
}

export function Caret() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden focusable={false}>
      <path d="M2 4l3 3 3-3" stroke="currentColor" strokeWidth="1.5" fill="none" />
    </svg>
  );
}

export function Plus() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden focusable={false}>
      <path d="M6 1v10M1 6h10" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

export function Dots() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden focusable={false}>
      <circle cx="3" cy="8" r="1.4" fill="currentColor" />
      <circle cx="8" cy="8" r="1.4" fill="currentColor" />
      <circle cx="13" cy="8" r="1.4" fill="currentColor" />
    </svg>
  );
}

export function SearchGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden focusable={false}>
      <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.5" fill="none" />
      <path d="M9.5 9.5L13 13" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}
