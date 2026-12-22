import { cn } from "@/lib/utils";

/**
 * The only chip in the app, and the only place that decides its colours. A tone means the same
 * on every screen: green is fine or done, amber needs attention, red is blocked or missing, grey
 * is closed or inactive. Blue and violet carry no judgement: they tell kinds apart.
 */
export type ChipTone = "success" | "warning" | "critical" | "neutral" | "info" | "accent";

const TONES: Record<ChipTone, string> = {
  success: "bg-green-100 text-green-800",
  warning: "bg-amber-100 text-amber-900",
  critical: "bg-red-100 text-red-800",
  neutral: "bg-gray-100 text-gray-700",
  info: "bg-sky-100 text-sky-800",
  accent: "bg-violet-100 text-violet-800",
};

interface Props {
  variant: ChipTone;
  label: string;
  className?: string;
}

export function StatusChip({ variant, label, className }: Props) {
  return (
    <span
      className={cn(
        "inline-flex items-center text-[11px] font-medium px-2 py-0.5 rounded-full whitespace-nowrap",
        TONES[variant],
        className,
      )}
    >
      {label}
    </span>
  );
}

export function stockStatusChip(stock: number, minimo: number) {
  if (stock === 0) return <StatusChip variant="critical" label="Sin stock" />;
  if (stock <= minimo) return <StatusChip variant="warning" label="Bajo stock" />;
  return <StatusChip variant="success" label="Normal" />;
}

/** Products, users and lots share it. */
export function activoChip(activo: boolean) {
  return activo ? <StatusChip variant="success" label="Activo" /> : <StatusChip variant="neutral" label="Inactivo" />;
}

/** Marks a request, note or movement approved by the same admin who filed it. */
export function autoaprobadaChip() {
  return <StatusChip variant="warning" label="Autoaprobada" />;
}

const TIPOS: Record<string, { variant: ChipTone; label: string }> = {
  INGRESO: { variant: "success", label: "Ingreso" },
  DESPACHO: { variant: "info", label: "Despacho" },
  AJUSTE: { variant: "warning", label: "Ajuste" },
  DEVOLUCION: { variant: "accent", label: "Devolución" },
};

/** Movements, requests and their alerts: the same operation always looks the same. */
export function tipoMovimientoChip(tipo: string) {
  if (tipo === "AJUSTE_PENDIENTE") return <StatusChip variant="warning" label="Ajuste o devolución" />;
  return <StatusChip {...(TIPOS[tipo.replace(/_PENDIENTE$/, "")] ?? { variant: "neutral", label: tipo })} />;
}

const ROLES: Record<string, ChipTone> = { ADMIN: "accent", OPERATOR: "info", VIEWER: "neutral" };
export function rolChip(rol: string) {
  return <StatusChip variant={ROLES[rol] ?? "neutral"} label={rol} />;
}
