import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { currency, formatDateTime } from "@/lib/formatters";
import type { SolicitudVersion } from "./types";
import { diffLineas, type LineaDiff, type LineaDiffField } from "./diffLineas";

const labels: Record<LineaDiffField, string> = { cantidad: "Unidades", unidadPresentacion: "Presentación", cantidadPresentacion: "Cantidad presentada", unidadesPorCaja: "Unidades por caja", costoUnitario: "Costo unitario", costoTotal: "Costo total", fechaVencimiento: "Vencimiento", descripcion: "Descripción", motivo: "Motivo" };
function value(field: LineaDiffField, data: string | number | null | undefined) {
  if (data == null) return "—";
  return field === "costoUnitario" || field === "costoTotal" ? currency(String(data)) : String(data);
}

export interface VersionTimelineProps {
  versiones: readonly SolicitudVersion[];
  selectedNumero: number;
  onSelect: (numero: number) => void;
  authorName?: (usuarioId: string) => string;
  renderChanges?: (changes: LineaDiff[], version: SolicitudVersion, previous: SolicitudVersion) => ReactNode;
}

export function VersionTimeline({ versiones, selectedNumero, onSelect, authorName, renderChanges }: VersionTimelineProps) {
  const sorted = [...versiones].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.numero - b.numero);
  const versions = versiones.filter(v => v.numero > 0).sort((a, b) => a.numero - b.numero);
  return <section aria-label="Historial de versiones" className="min-w-0 space-y-3">
    <h2 className="font-semibold text-gray-800">Historial de versiones</h2>
    {sorted.length === 0 ? <EmptyState title="Sin versiones" /> : <ol className="space-y-3">
      {sorted.map((version) => {
        const event = version.numero < 0;
        const previous = event ? undefined : versions[versions.indexOf(version) - 1];
        const changes = previous ? diffLineas(previous.lineas, version.lineas) : [];
        return <li key={version.id} className="min-w-0 rounded-card border border-gray-200 p-3 space-y-2">
          {event ? <p className="font-medium text-amber-900">Devuelta para corrección</p> : <Button variant={selectedNumero === version.numero ? "primary" : "outline"} size="sm"
            aria-pressed={selectedNumero === version.numero} onClick={() => onSelect(version.numero)}>
            Versión {version.numero}
          </Button>}
          <p className="break-words text-sm text-gray-700">{version.usuarioNombre ?? authorName?.(version.usuarioId) ?? `Usuario ${version.usuarioId}`}</p>
          <p className="text-xs text-gray-600"><time dateTime={version.createdAt}>{formatDateTime(version.createdAt)}</time></p>
          <p className="whitespace-pre-wrap break-words text-sm text-gray-700">{version.comentario || "Sin comentario"}</p>
          {previous && (renderChanges ? renderChanges(changes, version, previous) :
            <div className="text-xs text-gray-700 space-y-2"><p>Respecto a versión {previous.numero}: {changes.filter(c => c.tipo === "agregada").length} agregadas, {changes.filter(c => c.tipo === "eliminada").length} eliminadas, {changes.filter(c => c.tipo === "modificada").length} modificadas.</p>
              <ul className="space-y-2">{changes.filter(c => c.tipo !== "sinCambios").map((change, index) => <li key={index} className="break-words">
                <p>{change.actual?.productoNombre ?? change.anterior?.productoNombre}: {change.tipo}</p>
                {change.campos.map(field => <p key={field}>{labels[field]}: {value(field, change.anterior?.[field])} → {value(field, change.actual?.[field])}</p>)}
                {change.tipo !== "modificada" && <p>Unidades: {change.actual?.cantidad ?? change.anterior?.cantidad}</p>}
              </li>)}</ul>
            </div>)}
        </li>;
      })}
    </ol>}
  </section>;
}
