/**
 * Formatting helpers.
 *
 * Every formatter here is deterministic and locale-stable so server and
 * client render identical strings. That matters: a hydration mismatch in a
 * number is a visible bug.
 */

const LOCALE = "en-US";

/**
 * A number from the API is untrusted. Intl.NumberFormat renders NaN as the
 * string "NaN" and Infinity as "∞", both of which reach the page. The date
 * formatters already guard this way; the number formatters did not.
 */
function safe(n: number): number | null {
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}
const DASH = "\u2014";


export function formatInt(n: number): string {
  const v = safe(n);
  if (v === null) return DASH;
  return new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 }).format(v);
}

/** 1,284 -> "1.3k". Used where space is tight and precision is not the point. */
export function formatCompact(n: number): string {
  const v = safe(n);
  if (v === null) return DASH;
  if (Math.abs(v) < 1000) return formatInt(v);
  return new Intl.NumberFormat(LOCALE, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(v);
}

export function formatPercent(fraction: number, digits = 1): string {
  const v = safe(fraction);
  if (v === null) return DASH;
  // Scaling can overflow: 1e308 is finite, 1e308 * 100 is Infinity.
  const scaled = v * 100;
  if (!Number.isFinite(scaled)) return DASH;
  return `${scaled.toFixed(digits)}%`;
}
export function formatPercentInt(fraction: number): string {
  const v = safe(fraction);
  if (v === null) return DASH;
  const scaled = v * 100;
  if (!Number.isFinite(scaled)) return DASH;
  return `${Math.round(scaled)}%`;
}
/** Signed line delta, e.g. "+1,284 / −412". */
export function formatDelta(additions: number, deletions: number): string {
  const a = safe(additions);
  const d = safe(deletions);
  if (a === null || d === null) return DASH;
  return `+${formatInt(a)} / −${formatInt(d)}`;
}

export function formatDate(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(LOCALE, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(d);
}

export function formatMonthYear(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(LOCALE, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
}

export function formatRelative(iso: string, now = Date.now()): string {
  if (!iso) return "—";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "—";
  const diff = now - then;
  const mins = Math.round(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.round(months / 12)}y ago`;
}

/** "2026-W14" style week label, used in the grid tooltip. */
export function weekLabel(iso: string): string {
  return formatDate(iso);
}
