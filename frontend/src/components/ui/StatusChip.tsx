import { cn } from "@/lib/utils";

type Variant = "success" | "dispatch" | "return" | "critical" | "warning" | "neutral" | "pending" | "selfApproval";

const VARIANTS: Record<Variant, string> = {
  success: "bg-green-100 text-green-800",
  // Movement types share one weight and differ by hue: in green, out blue, back violet.
  dispatch: "bg-sky-100 text-sky-800",
  return: "bg-violet-100 text-violet-800",
  critical: "bg-red-100 text-red-800",
  warning: "bg-yellow-100 text-yellow-800",
  neutral: "bg-gray-100 text-gray-700",
  pending: "bg-gray-100 text-gray-700",
  selfApproval: "bg-amber-100 text-amber-900",
};

interface Props {
  variant: Variant;
  label: string;
  className?: string;
}

export function StatusChip({ variant, label, className }: Props) {
  return (
    <span
      className={cn(
        "inline-flex items-center text-[11px] font-medium px-2 py-0.5 rounded-full whitespace-nowrap",
        VARIANTS[variant],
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

export function tipoMovimientoChip(tipo: string) {
  if (tipo === "INGRESO") return <StatusChip variant="success" label="Ingreso" />;
  if (tipo === "DESPACHO") return <StatusChip variant="dispatch" label="Despacho" />;
  if (tipo === "AJUSTE") return <StatusChip variant="warning" label="Ajuste" />;
  if (tipo === "DEVOLUCION") return <StatusChip variant="return" label="Devolución" />;
  if (tipo === "AJUSTE_PENDIENTE") return <StatusChip variant="pending" label="Ajuste / devolución pendiente" />;
  if (tipo === "DESPACHO_PENDIENTE" || tipo === "INGRESO_PENDIENTE")
    return <StatusChip variant="pending" label="Pendiente" />;
  return <StatusChip variant="neutral" label={tipo} />;
}
