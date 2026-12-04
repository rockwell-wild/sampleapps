import type { InputHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/**
 * A row selection checkbox for small lists. It stays out of the way until the row is hovered or
 * focused, or something is already selected (`always`), and is always shown on touch screens. The
 * row must carry the `group/row` class.
 */
export function SelectBox({
  always,
  className,
  ...props
}: { always?: boolean } & Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <input
      type="checkbox"
      {...props}
      className={cn(
        "size-4 shrink-0 cursor-pointer rounded transition-opacity",
        always
          ? "opacity-100"
          : "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 checked:opacity-100 [@media(hover:none)]:opacity-100",
        className,
      )}
    />
  );
}
