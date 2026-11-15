import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { formatDateTime } from "@/lib/formatters";
import type { SolicitudVersion } from "./types";
import { diffLineas, type LineaDiff } from "./diffLineas";

export interface VersionTimelineProps {
  versiones: readonly SolicitudVersion[];
  selectedNumero: number;
  onSelect: (numero: number) => void;
  authorName?: (usuarioId: string) => string;
  renderChanges?: (changes: LineaDiff[], version: SolicitudVersion, previous: SolicitudVersion) => ReactNode;
}

export function VersionTimeline({ versiones, selectedNumero, onSelect, authorName, renderChanges }: VersionTimelineProps) {
  const sorted = [...versiones].sort((a, b) => a.numero - b.numero);
  return <section aria-label="Historial de versiones" className="min-w-0 space-y-3">
    <h2 className="font-semibold text-gray-800">Historial de versiones</h2>
    {sorted.length === 0 ? <EmptyState title="Sin versiones" /> : <ol className="space-y-3">
      {sorted.map((version, i) => {
        const previous = sorted[i - 1];
        const changes = previous ? diffLineas(previous.lineas, version.lineas) : [];
        return <li key={version.id} className="min-w-0 rounded-card border border-gray-200 p-3 space-y-2">
          <Button variant={selectedNumero === version.numero ? "primary" : "outline"} size="sm"
            aria-pressed={selectedNumero === version.numero} onClick={() => onSelect(version.numero)}>
            Versión {version.numero}
          </Button>
          <p className="break-words text-sm text-gray-700">{authorName?.(version.usuarioId) ?? `Usuario ${version.usuarioId}`}</p>
          <p className="text-xs text-gray-600"><time dateTime={version.createdAt}>{formatDateTime(version.createdAt)}</time></p>
          <p className="whitespace-pre-wrap break-words text-sm text-gray-700">{version.comentario || "Sin comentario"}</p>
          {previous && (renderChanges ? renderChanges(changes, version, previous) :
            <p className="text-xs text-gray-600">Respecto a versión {previous.numero}: {changes.filter(c => c.tipo === "agregada").length} agregadas, {changes.filter(c => c.tipo === "eliminada").length} eliminadas, {changes.filter(c => c.tipo === "modificada").length} modificadas.</p>)}
        </li>;
      })}
    </ol>}
  </section>;
}
