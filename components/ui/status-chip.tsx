import { cn } from "@/lib/utils";

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

const DOT: Record<Tone, string> = {
  neutral: "bg-muted-foreground",
  info: "bg-primary",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
};

const TINT: Record<Tone, string> = {
  neutral: "bg-muted",
  info: "bg-[color-mix(in_srgb,var(--primary)_12%,transparent)]",
  success: "bg-[color-mix(in_srgb,var(--success)_14%,transparent)]",
  warning: "bg-[color-mix(in_srgb,var(--warning)_16%,transparent)]",
  danger: "bg-[color-mix(in_srgb,var(--danger)_12%,transparent)]",
};

/** One tone per lifecycle state, shared by every record type so the same word always looks the same. */
const TONE_BY_STATUS: Record<string, Tone> = {
  draft: "neutral",
  mine: "neutral",
  "in review": "warning",
  "needs attention": "warning",
  invited: "warning",
  approved: "info",
  signed: "success",
  active: "success",
  applied: "success",
  removed: "danger",
};

/** Status as a dot plus text. The text always carries the meaning; the colour only reinforces it. */
export function StatusChip({
  status,
  tone,
  className,
}: {
  status: string;
  tone?: Tone;
  className?: string;
}) {
  const t = tone ?? TONE_BY_STATUS[status.toLowerCase()] ?? "neutral";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium text-foreground",
        TINT[t],
        className,
      )}
    >
      <span aria-hidden className={cn("size-1.5 rounded-full", DOT[t])} />
      {status}
    </span>
  );
}
