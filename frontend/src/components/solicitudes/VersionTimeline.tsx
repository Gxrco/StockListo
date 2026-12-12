import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { formatDateTime } from "@/lib/formatters";
import type { SolicitudVersion } from "./types";
import { diffLineas, type LineaDiff } from "./diffLineas";
import { hasChanges, versionChangelog, type VersionChangelog } from "./changelog";

const VISIBLE = 5;

function units(n: number) { return `${n} ${n === 1 ? "ud." : "uds."}`; }

function Group<T extends { productoId: string }>({ title, tone, items, render }: { title: string; tone: string; items: T[]; render: (item: T) => string }) {
  if (!items.length) return null;
  const rows = (list: T[]) => list.map(item => <li key={item.productoId} className="break-words">{render(item)}</li>);
  return <div>
    <p className={`font-medium ${tone}`}>{title} ({items.length})</p>
    <ul className="mt-1 space-y-0.5 pl-3">{rows(items.slice(0, VISIBLE))}</ul>
    {items.length > VISIBLE && <details className="pl-3">
      <summary className="cursor-pointer text-[hsl(var(--primary))] pointer-coarse:min-h-11 content-center">Ver {items.length - VISIBLE} más</summary>
      <ul className="mt-1 space-y-0.5">{rows(items.slice(VISIBLE))}</ul>
    </details>}
  </div>;
}

function Changelog({ log }: { log: VersionChangelog }) {
  if (!hasChanges(log)) return <p className="text-xs text-gray-600">Sin cambios en los productos.</p>;
  return <div className="space-y-2 text-xs text-gray-700">
    <Group title="Productos agregados" tone="text-green-800" items={log.agregados} render={p => `${p.nombre} · ${units(p.despues)}`} />
    <Group title="Cantidad modificada" tone="text-amber-900" items={log.cantidad} render={p => `${p.nombre}: ${p.antes} → ${units(p.despues)}`} />
    <Group title="Datos modificados" tone="text-amber-900" items={log.datos} render={p => `${p.nombre}: ${p.campos.map(c => `${c.campo} ${c.antes} → ${c.despues}`).join(" · ")}`} />
    <Group title="Productos eliminados" tone="text-red-700" items={log.eliminados} render={p => `${p.nombre} · ${units(p.antes)}`} />
  </div>;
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
          {event
            ? <p className="whitespace-pre-wrap break-words text-sm text-gray-700">{version.comentario}</p>
            : version.comentario && <div className="text-sm text-gray-700"><p className="text-xs font-medium text-gray-800">Comentario agregado</p><p className="whitespace-pre-wrap break-words">{version.comentario}</p></div>}
          {previous && (renderChanges ? renderChanges(changes, version, previous) : <Changelog log={versionChangelog(previous.lineas, version.lineas)} />)}
        </li>;
      })}
    </ol>}
  </section>;
}
