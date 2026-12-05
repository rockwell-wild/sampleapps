import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-[background-color,transform] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-[color-mix(in_srgb,var(--primary)_88%,black)]",
        outline: "border border-border bg-card hover:bg-muted",
        ghost: "hover:bg-muted",
      },
      size: {
        default: "h-10 px-5 py-2",
        sm: "h-8 px-3",
        lg: "h-12 px-7 text-base",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps
  extends React.ComponentProps<"button">, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /**
   * Why the action is not available to this person. The button stays focusable (`aria-disabled`,
   * clicks ignored) and shows the reason on hover, keyboard focus or tap, linked with
   * `aria-describedby`, unlike `disabled` plus a `title` that no one can reach.
   */
  blockedReason?: string;
}

export function Button({
  className,
  variant,
  size,
  asChild,
  blockedReason,
  ...props
}: ButtonProps) {
  const reasonId = React.useId();
  const Comp = asChild ? Slot : "button";
  if (!blockedReason || asChild)
    return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} />;
  const { onClick: _onClick, disabled: _disabled, title: _title, ...rest } = props;
  void _onClick;
  void _disabled;
  void _title;
  return (
    <span className="group relative inline-flex">
      <button
        {...rest}
        aria-disabled="true"
        aria-describedby={cn(props["aria-describedby"], reasonId)}
        onClick={(e) => e.preventDefault()}
        className={cn(
          buttonVariants({ variant, size }),
          "cursor-not-allowed opacity-50",
          className,
        )}
      />
      <span
        id={reasonId}
        role="tooltip"
        data-testid="blocked-reason"
        className="pointer-events-none absolute top-full left-1/2 z-30 mt-2 hidden w-max max-w-64 -translate-x-1/2 rounded-lg bg-foreground px-3 py-2 text-xs font-normal whitespace-normal text-background shadow-lg group-focus-within:block group-hover:block"
      >
        {blockedReason}
      </span>
    </span>
  );
}

export { buttonVariants };
