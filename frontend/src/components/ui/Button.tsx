import { forwardRef } from "react";
import { cn } from "@/lib/utils";

export type ButtonVariant = "primary" | "accent" | "ghost" | "outline" | "destructive";
export type ButtonSize = "sm" | "md";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

const base =
  "pointer-coarse:min-h-11 pointer-coarse:min-w-11 inline-flex items-center justify-center gap-2 font-medium transition-[color,background-color,border-color,box-shadow,opacity,scale] active:scale-[0.98] motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-[hsl(var(--primary))] text-white shadow-[0_10px_22px_rgba(2,88,100,0.16)] hover:bg-[hsl(var(--primary)/0.9)] focus-visible:ring-[hsl(var(--primary))]",
  accent:  "bg-[hsl(var(--accent))] text-[hsl(var(--accent-foreground))] hover:bg-[hsl(var(--accent)/0.85)] focus-visible:ring-[hsl(var(--primary))]",
  ghost:   "text-gray-600 hover:bg-gray-100 focus-visible:ring-[hsl(var(--primary))]",
  outline: "border border-[hsl(var(--border))] bg-white text-gray-700 shadow-sm hover:bg-gray-50 focus-visible:ring-[hsl(var(--primary))]",
  destructive: "bg-[hsl(var(--error))] text-white hover:bg-[hsl(var(--error)/0.9)] focus-visible:ring-[hsl(var(--primary))]",
};

const sizes: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-xs rounded-btn",
  md: "h-10 px-4 text-sm rounded-btn",
};

export const buttonClass = (variant: ButtonVariant, size: ButtonSize, className?: string) =>
  cn(base, variants[variant], sizes[size], className);

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = "primary", size = "md", loading, className, children, disabled, ...props }, ref) => (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={buttonClass(variant, size, className)}
      {...props}
    >
      {loading && (
        <span className="h-3.5 w-3.5 rounded-full border-2 border-current border-t-transparent animate-spin motion-reduce:animate-none" />
      )}
      {children}
    </button>
  ),
);
Button.displayName = "Button";
