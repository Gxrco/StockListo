import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Download } from "lucide-react";
import { Button } from "./Button";
import { MenuContent, MenuItem } from "./MenuContent";

export interface ExportMenuProps {
  formats: { id: string; label: string }[];
  onExport: (id: string) => Promise<void> | void;
  loading?: boolean;
}

export function ExportMenu({ formats, onExport, loading = false }: ExportMenuProps) {
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild><Button type="button" variant="outline" loading={loading} disabled={formats.length === 0}><Download size={16} aria-hidden="true" />Exportar</Button></DropdownMenu.Trigger>
    <MenuContent aria-label="Formatos de exportación">
      {formats.map(format => <MenuItem key={format.id} disabled={loading} onSelect={() => { void onExport(format.id); }}>{format.label}</MenuItem>)}
    </MenuContent>
  </DropdownMenu.Root>;
}
