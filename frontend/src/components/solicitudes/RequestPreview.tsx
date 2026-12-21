import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { currency, formatDateTime, lotLabel, type LotLabelData } from "@/lib/formatters";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusChip } from "@/components/ui/StatusChip";

type PreviewLot = LotLabelData & { cantidad: number; costoUnitario: string };
export type ApprovalDetail = {
  lineas: { lineId: string; productoNombre: string; presentacion: string; cantidadPresentacion: number; cantidad: number; costoUnitario: string; totalCosto: string; bajoMinimo: boolean }[];
  solicitante: { id: string; nombre: string | null }; createdAt: string; esperaSegundos: number; totalCosto: string;
  motivo?: string | null; detalle?: string | null;
  previewDisponible: boolean;
  preview: { lines: { lineId: string; productoNombre: string; cambio: boolean; faltante: number; lotesOriginales: PreviewLot[]; lotesActuales: PreviewLot[] }[]; ejecutable: boolean; totalCosto: string } | null;
};
export function RequestPreview({ id, open = true }: { id: string; open?: boolean }) {
  const query = useQuery({ enabled: open, queryKey: ["request-detail", id], queryFn: () => api.get<{ data: ApprovalDetail }>(`/alerts/${id}/detail`) });
  const d = query.data?.data;
  return <div className="mt-3 space-y-3">
    {d && <p className="text-xs">Solicitó: {d.solicitante.nombre ?? "—"} · {formatDateTime(d.createdAt)} · Espera: {Math.floor(d.esperaSegundos / 3600)} horas · Total: {currency(d.totalCosto)}</p>}
    {d?.motivo && <p>Motivo: {d.motivo}{d.detalle ? ` · ${d.detalle}` : ""}</p>}
    <DataTable rows={d?.lineas ?? []} rowKey={r => r.lineId} loading={query.isPending} error={query.error} onRetry={() => void query.refetch()} empty={<EmptyState title="Sin líneas" />} columns={[
      { id: "producto", header: "Producto", priority: "primary", cell: r => r.productoNombre },
      { id: "presentacion", header: "Presentación", priority: "secondary", cell: r => `${r.cantidadPresentacion} ${r.presentacion === "caja" ? (r.cantidadPresentacion === 1 ? "caja" : "cajas") : (r.cantidadPresentacion === 1 ? "unidad" : "unidades")}` },
      { id: "unidades", header: "Unidades", priority: "secondary", cell: r => r.cantidad },
      { id: "costo", header: "Costo unitario", priority: "detail", cell: r => currency(r.costoUnitario) },
      { id: "total", header: "Total", priority: "secondary", cell: r => currency(r.totalCosto) },
      { id: "minimo", header: "Stock", priority: "secondary", cell: r => r.bajoMinimo ? <StatusChip variant="warning" label="Quedará bajo el mínimo" /> : "—" },
    ]} />
    {d?.preview && <p className="text-xs">{d.preview.ejecutable ? "Disponible para ejecutar" : "Stock insuficiente"} · Costo actual: {currency(d.preview.totalCosto)}</p>}
    {d?.preview?.lines.filter(l => l.cambio || l.faltante).map(l => <div key={l.lineId} className="text-xs text-orange-700"><p>{l.productoNombre}: se reasignarán los lotes. Faltante: {l.faltante}</p><p>Lotes originales: {l.lotesOriginales.map(lot => `${lotLabel(lot)}: ${lot.cantidad} unidades a ${currency(lot.costoUnitario)}`).join("; ") || "Ninguno"}</p><p>Lotes actuales: {l.lotesActuales.map(lot => `${lotLabel(lot)}: ${lot.cantidad} unidades a ${currency(lot.costoUnitario)}`).join("; ") || "Ninguno"}</p></div>)}
    {d && !d.previewDisponible && <p role="alert">La vista previa de lotes aún no está disponible.</p>}
  </div>;
}

