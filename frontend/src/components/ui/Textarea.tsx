import { forwardRef, useId, useState } from "react";
import { cn } from "@/lib/utils";

interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ label, error, hint, className, id, required, rows = 3, value, defaultValue, maxLength, onChange, "aria-describedby": describedBy, ...props }, ref) => {
    const generatedId = useId();
    const inputId = id ?? generatedId;
    const [length, setLength] = useState(() => String(defaultValue ?? "").length);
    const descriptionId = error || hint ? `${inputId}-description` : undefined;
    const counterId = maxLength !== undefined ? `${inputId}-counter` : undefined;
    return (
      <div className="space-y-1">
        {label && (
          <label htmlFor={inputId} className="block text-xs font-medium text-gray-700">
            {label}{required && <span aria-hidden="true" className="text-[hsl(var(--error))]"> *</span>}
          </label>
        )}
        <textarea
          ref={ref}
          id={inputId}
          required={required}
          aria-label={label}
          rows={rows}
          value={value}
          defaultValue={defaultValue}
          maxLength={maxLength}
          aria-invalid={error ? true : undefined}
          aria-describedby={[describedBy, descriptionId, counterId].filter(Boolean).join(" ") || undefined}
          className={cn(
            "w-full px-3 py-2 border rounded-btn text-base md:text-sm pointer-coarse:min-h-11 bg-white transition-colors",
            "placeholder:text-gray-400",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--primary))] focus-visible:border-transparent",
            "disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400",
            error
              ? "border-[hsl(var(--error))] focus-visible:ring-[hsl(var(--error))]"
              : "border-[hsl(var(--border))]",
            className,
          )}
          onChange={event => {
            setLength(event.currentTarget.value.length);
            onChange?.(event);
          }}
          {...props}
        />
        {error && <p id={descriptionId} className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none text-xs text-[hsl(var(--error))]">{error}</p>}
        {hint && !error && <p id={descriptionId} className="text-xs text-gray-400">{hint}</p>}
        {maxLength !== undefined && <p id={counterId} aria-live="polite" className="text-xs text-gray-400">{value !== undefined ? String(value).length : length}/{maxLength}</p>}
      </div>
    );
  },
);
Textarea.displayName = "Textarea";
