import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { cn } from "@/lib/utils";

export function MenuContent({ className, ...props }: React.ComponentPropsWithoutRef<typeof DropdownMenu.Content>) {
  return <DropdownMenu.Portal><DropdownMenu.Content align="end" sideOffset={6} collisionPadding={8}
    className={cn("z-[60] min-w-40 max-w-[calc(100vw-1rem)] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto rounded-btn border bg-white p-1 shadow-lg", className)} {...props} /></DropdownMenu.Portal>;
}

export function MenuItem({ destructive, className, ...props }: React.ComponentPropsWithoutRef<typeof DropdownMenu.Item> & { destructive?: boolean }) {
  return <DropdownMenu.Item className={cn("flex cursor-pointer items-center gap-2 rounded px-3 py-2 text-sm break-words outline-none pointer-coarse:min-h-11 data-[highlighted]:bg-[hsl(var(--muted))] data-[highlighted]:ring-2 data-[highlighted]:ring-inset data-[highlighted]:ring-[hsl(var(--primary))] data-[disabled]:pointer-events-none data-[disabled]:opacity-50", destructive ? "text-[hsl(var(--error))]" : "text-gray-700", className)} {...props} />;
}
