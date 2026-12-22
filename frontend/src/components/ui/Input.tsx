import { forwardRef, useId } from "react";
import { cn } from "@/lib/utils";

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ label, error, hint, className, id, required, ...props }, ref) => {
    const generatedId = useId();
    const inputId = id ?? generatedId;
    return (
      <div className="space-y-1">
        {label && (
          <label htmlFor={inputId} className="block text-xs font-medium text-gray-700">
            {label}{required && <span aria-hidden="true" className="text-[hsl(var(--error))]"> *</span>}
          </label>
        )}
        <input
          ref={ref}
          id={inputId}
          required={required}
          aria-label={label}
          className={cn(
            "w-full h-10 px-3 border rounded-btn text-base md:text-sm pointer-coarse:min-h-11 bg-white transition-colors",
            "placeholder:text-gray-400",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--primary))] focus-visible:border-transparent",
            error
              ? "border-[hsl(var(--error))] focus-visible:ring-[hsl(var(--error))]"
              : "border-[hsl(var(--border))]",
            // Safari paints today's date in an empty date field: grey tells it apart from a chosen one.
            props.type === "date" && props.value === "" && "text-gray-500",
            className,
          )}
          {...props}
        />
        {error && <p className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none text-xs text-[hsl(var(--error))]">{error}</p>}
        {hint && !error && <p className="text-xs text-gray-400">{hint}</p>}
      </div>
    );
  },
);
Input.displayName = "Input";
