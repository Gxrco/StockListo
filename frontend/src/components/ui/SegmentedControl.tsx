import { SlidingIndicator } from "./SlidingIndicator";
import { useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface SegmentedControlProps {
  options: { value: string; label: string; icon?: ReactNode }[];
  value: string;
  onChange: (value: string) => void;
  "aria-label": string;
}

export function SegmentedControl({ options, value, onChange, "aria-label": label }: SegmentedControlProps) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  return <div role="radiogroup" aria-label={label} className="relative inline-flex max-w-full flex-wrap gap-1 rounded-btn border bg-[hsl(var(--panel))] p-1">
    {options.map((option, index) => <button key={option.value} ref={node => { buttons.current[index] = node; }} type="button" role="radio"
      aria-checked={option.value === value} tabIndex={option.value === value || (!options.some(item => item.value === value) && index === 0) ? 0 : -1}
      className={cn("relative z-10 transition-colors inline-flex min-w-0 items-center justify-center gap-2 break-words rounded-btn px-3 py-2 text-sm pointer-coarse:min-h-11 pointer-coarse:min-w-11", option.value === value ? "text-white" : "text-gray-700 hover:bg-white")}
      onClick={() => onChange(option.value)} onKeyDown={event => {
        let next: number;
        if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (index + 1) % options.length;
        else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (index - 1 + options.length) % options.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = options.length - 1;
        else return;
        event.preventDefault(); buttons.current[next]?.focus(); onChange(options[next].value);
      }}>{option.icon && <span aria-hidden="true">{option.icon}</span>}{option.label}</button>)}
    <SlidingIndicator value={value} selector='[aria-checked="true"]' className="rounded-btn bg-[hsl(var(--primary))]" />
  </div>;
}
