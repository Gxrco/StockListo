import { ChevronDown } from "lucide-react";
import { forwardRef, useId } from "react";
import { cn } from "@/lib/utils";
interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
    label?: string;
    error?: string;
    options: Array<{
        value: string;
        label: string;
    }>;
    placeholder?: string;
}
export const Select = forwardRef<HTMLSelectElement, SelectProps>(({ label, error, options, placeholder, className, id, required, ...props }, ref) => {
    const generatedId = useId();
    const selectId = id ?? generatedId;
    return (<div className="space-y-1">
        {label && (<label htmlFor={selectId} className="block text-xs font-medium text-gray-700">
            {label}{required && <span aria-hidden="true" className="text-[hsl(var(--error))]"> *</span>}
          </label>)}
        <div className="relative">
        <select ref={ref} id={selectId} required={required} aria-label={label} className={cn("w-full h-9 pl-3 pr-9 border rounded-btn text-base md:text-sm pointer-coarse:min-h-11 bg-white transition-colors appearance-none", "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--primary))] focus-visible:border-transparent", error ? "border-[hsl(var(--error))]" : "border-[hsl(var(--border))]", className)} {...props}>
          {placeholder && <option value="">{placeholder}</option>}
          {options.map((opt) => (<option key={opt.value} value={opt.value}>
              {opt.label}
            </option>))}
        </select>
        <ChevronDown aria-hidden="true" size={14} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-gray-400"/>
        </div>
        {error && <p className="text-xs text-[hsl(var(--error))]">{error}</p>}
      </div>);
});
Select.displayName = "Select";
