import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-[background-color,border-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50 focus-visible:ring-offset-1 focus-visible:ring-offset-bg disabled:pointer-events-none disabled:opacity-45 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        // The single terracotta call to action on a surface.
        primary: "bg-brand text-onbrand shadow-soft hover:bg-brand-hover",
        // A firmer secondary action, used for per-row actions so rows stay calm.
        solid: "border border-line bg-card text-fg shadow-soft hover:border-subtle/50 hover:bg-surface",
        outline: "border border-line bg-card text-fg shadow-soft hover:border-subtle/50 hover:bg-surface",
        ghost: "text-muted hover:bg-hover hover:text-fg",
        danger: "border border-danger/25 bg-card text-danger shadow-soft hover:border-danger/40 hover:bg-danger/[0.06]",
        success: "border border-ok/25 bg-card text-ok shadow-soft hover:border-ok/40 hover:bg-ok/[0.06]",
      },
      size: { sm: "h-8 px-2.5 text-[13px] [&_svg]:h-3.5 [&_svg]:w-3.5", md: "h-9 px-3.5 text-sm [&_svg]:h-4 [&_svg]:w-4", lg: "h-10 px-4 text-sm [&_svg]:h-4 [&_svg]:w-4", icon: "h-8 w-8 [&_svg]:h-4 [&_svg]:w-4" },
    },
    defaultVariants: { variant: "outline", size: "md" },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, loading, children, disabled, ...props }, ref) => (
    <button ref={ref} className={cn(buttonVariants({ variant, size }), className)} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
      {loading && <Loader2 className="animate-spin" />}
      {children}
    </button>
  ),
);
Button.displayName = "Button";
