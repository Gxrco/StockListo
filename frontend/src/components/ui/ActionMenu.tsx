import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { MoreHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "./Button";
import { MenuContent, MenuItem } from "./MenuContent";

export interface ActionMenuProps {
  label: string;
  items: { label: string; icon?: ReactNode; onSelect: () => void; destructive?: boolean; disabled?: boolean }[];
}

// The action waits for the menu to close: a dialog opened while the menu still blocks the page
// would restore that block on closing and leave the page unclickable.
export function ActionMenu({ label, items }: ActionMenuProps) {
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild><Button type="button" variant="ghost" aria-label={label} disabled={items.length === 0} className="h-8 w-8 p-0"><MoreHorizontal size={18} aria-hidden="true" /></Button></DropdownMenu.Trigger>
    <MenuContent aria-label={label}>
      {items.map((item, index) => <MenuItem key={index} destructive={item.destructive} disabled={item.disabled} onSelect={() => { setTimeout(item.onSelect, 0); }}>{item.icon && <span aria-hidden="true">{item.icon}</span>}{item.label}</MenuItem>)}
    </MenuContent>
  </DropdownMenu.Root>;
}
