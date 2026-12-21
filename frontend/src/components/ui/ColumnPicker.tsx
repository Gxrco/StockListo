import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, Columns3 } from "lucide-react";
import { Button } from "./Button";
import { MenuContent, MenuItem } from "./MenuContent";

export const kardexColumns = [
  { id: "fecha", label: "Fecha", required: true },
  { id: "tipo", label: "Tipo" },
  { id: "referencia", label: "Referencia" },
  { id: "lote", label: "Lote" },
  { id: "usuario", label: "Usuario" },
  { id: "autorizo", label: "Autorizó" },
  { id: "cantidad", label: "Cantidad", required: true },
  { id: "saldo", label: "Saldo", required: true },
  { id: "costo", label: "Costo unit." },
] as const;
export type KardexColumn = typeof kardexColumns[number]["id"];
const storageKey = "stocklisto-kardex-columns";

export function normalizeKardexColumns(value?: readonly string[] | null): KardexColumn[] {
  return kardexColumns.filter(column => value == null || ("required" in column && column.required) || value.includes(column.id)).map(column => column.id);
}

export function readKardexColumns(): KardexColumn[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    return normalizeKardexColumns(Array.isArray(saved) && saved.every(key => typeof key === "string") ? saved : null);
  } catch { return normalizeKardexColumns(); }
}

export function saveKardexColumns(columns: readonly string[]): void {
  try { localStorage.setItem(storageKey, JSON.stringify(normalizeKardexColumns(columns))); } catch { /* Storage may be unavailable. */ }
}

export function ColumnPicker({ value, onChange }: { value: readonly KardexColumn[]; onChange: (columns: KardexColumn[]) => void }) {
  const selected = normalizeKardexColumns(value);
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild><Button type="button" variant="outline"><Columns3 size={16} aria-hidden="true" />Columnas ({selected.length}/{kardexColumns.length})</Button></DropdownMenu.Trigger>
    <MenuContent aria-label="Columnas visibles y de exportación">
      {kardexColumns.map(column => <DropdownMenu.CheckboxItem key={column.id} checked={selected.includes(column.id)}
        disabled={"required" in column && column.required} onSelect={event => event.preventDefault()}
        onCheckedChange={checked => onChange(normalizeKardexColumns(checked ? [...selected, column.id] : selected.filter(id => id !== column.id)))}
        className="flex cursor-pointer items-center gap-2 rounded px-3 py-2 text-sm text-gray-700 outline-none pointer-coarse:min-h-11 data-[highlighted]:bg-gray-100 data-[highlighted]:ring-2 data-[highlighted]:ring-inset data-[highlighted]:ring-[hsl(var(--primary))] data-[disabled]:text-gray-600 data-[disabled]:cursor-default">
        <span className="flex h-4 w-4 items-center justify-center border rounded"><DropdownMenu.ItemIndicator><Check size={14} aria-hidden="true" /></DropdownMenu.ItemIndicator></span>{column.label}
      </DropdownMenu.CheckboxItem>)}
      <DropdownMenu.Separator className="my-1 border-t" />
      <MenuItem onSelect={() => onChange(normalizeKardexColumns())}>Restablecer</MenuItem>
    </MenuContent>
  </DropdownMenu.Root>;
}
