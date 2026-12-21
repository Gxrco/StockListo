import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { cn } from "@/lib/utils";

// No exit animation: a menu that lingers keeps its focus trap and breaks focus return for the dialog an item opens.
export function MenuContent({ className, ...props }: React.ComponentPropsWithoutRef<typeof DropdownMenu.Content>) {
  return <DropdownMenu.Portal><DropdownMenu.Content align="end" sideOffset={6} collisionPadding={8}
    className={cn("origin-[var(--radix-dropdown-menu-content-transform-origin)] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=open]:duration-150 motion-reduce:animate-none z-[60] min-w-40 max-w-[calc(100vw-1rem)] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto rounded-btn border bg-white p-1 shadow-lg", className)} {...props} /></DropdownMenu.Portal>;
}

export function MenuItem({ destructive, className, ...props }: React.ComponentPropsWithoutRef<typeof DropdownMenu.Item> & { destructive?: boolean }) {
  return <DropdownMenu.Item className={cn("flex cursor-pointer items-center gap-2 rounded px-3 py-2 text-sm break-words outline-none pointer-coarse:min-h-11 data-[highlighted]:bg-[hsl(var(--muted))] data-[highlighted]:ring-2 data-[highlighted]:ring-inset data-[highlighted]:ring-[hsl(var(--primary))] data-[disabled]:pointer-events-none data-[disabled]:opacity-50", destructive ? "text-[hsl(var(--error))]" : "text-gray-700", className)} {...props} />;
}
