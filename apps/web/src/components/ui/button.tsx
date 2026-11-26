import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";

// Adapted from the shadcn/ui Button registry for Scoutly's existing color palette.
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "bg-sky-300 text-slate-950 hover:bg-sky-200",
        outline: "border border-slate-600 hover:bg-slate-800",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

export function Button({
  className,
  variant,
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return (
    <button
      data-slot="button"
      data-variant={variant ?? "default"}
      className={buttonVariants({ variant, className })}
      {...props}
    />
  );
}
