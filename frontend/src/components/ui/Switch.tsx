import { cn } from "@/lib/utils";

export interface SwitchProps {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}

export function Switch({ label, checked, onCheckedChange, disabled }: SwitchProps) {
  return <button type="button" role="switch" aria-checked={checked} disabled={disabled}
    onClick={() => onCheckedChange(!checked)}
    className="inline-flex min-h-11 min-w-11 items-center gap-3 rounded-btn text-sm text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--primary))] focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed">
    <span aria-hidden="true" className={cn("flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors", checked ? "bg-[hsl(var(--primary))]" : "bg-gray-500")}>
      <span className={cn("h-5 w-5 rounded-full bg-white transition-transform motion-reduce:transition-none", checked && "translate-x-5")} />
    </span>
    {label}
  </button>;
}
