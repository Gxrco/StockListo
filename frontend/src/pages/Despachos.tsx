import { useAuthStore } from "@/stores/authStore";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ClipboardCheck, FileText } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { Input } from "@/components/ui/Input";
import { DateCell } from "@/components/ui/DateCell";
import { DataTable } from "@/components/ui/DataTable";
import { StatusChip } from "@/components/ui/StatusChip";
import { Select } from "@/components/ui/Select";
import { api } from "@/lib/api";
import { useUrlFilters } from "@/lib/useUrlFilters";
import { currency, compareDecimal } from "@/lib/formatters";

export const despachoEstados = {
  EJECUTADO: { variant: "success", label: "Ejecutado" },
  PENDIENTE: { variant: "warning", label: "Pendiente" },
  RECHAZADO: { variant: "critical", label: "Rechazado" },
  CANCELADO: { variant: "neutral", label: "Cancelado" },
  VENCIDO: { variant: "neutral", label: "Vencido" },
} as const;

export interface DespachoHeader {
  id: string; numero: number; estado: keyof typeof despachoEstados; solicitante: string;
  solicitudId?: string | null; solicitudReferencia?: string | null;
  autorizo: string | null; destino: string; observaciones: string | null;
  totalUnidades: number; totalCosto: string; createdAt: string; fechaEjecucion: string | null;
}

export default function Despachos() {
  const user = useAuthStore(s => s.user);
  const { get, page, update } = useUrlFilters();
  const estado = get("estado"), desde = get("desde"), hasta = get("hasta");
  const query = useQuery({
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[1] === user?.id && previousQuery?.queryKey[2] === user?.rol ? keepPreviousData(previous) : undefined,
    queryKey: ["despachos", user?.id, user?.rol, estado, desde, hasta, page],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), limit: "20" });
      if (estado) params.set("estado", estado);
      if (desde) params.set("desde", desde);
      if (hasta) params.set("hasta", hasta);
      return api.get<{ data: DespachoHeader[]; meta: { total: number } }>(`/despachos?${params}`);
    },
  });
  return <div className="space-y-4">
    <div>
      <h1 className="text-xl font-bold text-gray-800">Notas de despacho</h1>
      <p className="text-xs text-gray-500 mt-1">{user?.rol === "ADMIN" ? "Consulta el estado y el detalle de todos los despachos." : "Consulta el estado y el detalle de tus despachos."}</p>
    </div>
    <div className="flex flex-wrap gap-4 items-end">
      <Select label="Estado" value={estado} onChange={e => { update({ estado: e.target.value, pagina: null }); }} options={[
        { value: "", label: "Todos" }, { value: "EJECUTADO", label: "Ejecutado" },
        { value: "PENDIENTE", label: "Pendiente" }, { value: "RECHAZADO", label: "Rechazado" },
        { value: "CANCELADO", label: "Cancelado" }, { value: "VENCIDO", label: "Vencido" },
      ]} />
      <Input label="Desde" type="date" value={desde} onChange={e => { update({ desde: e.target.value, pagina: null }); }} />
      <Input label="Hasta" type="date" value={hasta} onChange={e => { update({ hasta: e.target.value, pagina: null }); }} />
      {(estado || desde || hasta) && <Button variant="outline" onClick={() => update({ estado: null, desde: null, hasta: null, pagina: null })}>Limpiar filtros</Button>}
    </div>
    <DataTable rows={query.data?.data ?? []} rowKey={row => row.id} refreshing={query.isPlaceholderData} loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()}
      columns={[
        { id: "numero", header: "Número", priority: "primary", cell: row => <><p className="font-medium text-gray-800">#{row.numero}</p>{row.solicitudId && <p className="text-xs text-gray-600">{row.solicitudReferencia}</p>}</> },
        { id: "fecha", header: "Fecha", priority: "secondary", cell: row => <DateCell iso={row.createdAt} /> },
        { id: "estado", header: "Estado", priority: "secondary", cell: row => <StatusChip {...despachoEstados[row.estado]} /> },
        { id: "solicitante", header: "Solicitante", priority: "detail", cell: row => row.solicitante },
        { id: "destino", header: "Destino", priority: "secondary", cell: row => row.destino || "Sin especificar" },
        { id: "unidades", header: "Unidades", priority: "secondary", cell: row => row.totalUnidades },
        { id: "costo", header: "Costo total", priority: "detail", cell: row => currency(row.totalCosto), compare: (a, b) => compareDecimal(a.totalCosto, b.totalCosto) },
        { id: "acciones", header: "Acciones", priority: "secondary", cell: row => <div className="flex flex-wrap gap-2 lg:flex-nowrap">
          <ButtonLink size="sm" className="whitespace-nowrap" to={`/despachos/${row.id}`} aria-label={`Ver nota #${row.numero}`}><FileText size={14} aria-hidden="true" />Ver nota</ButtonLink>
          {row.solicitudId && <ButtonLink size="sm" className="whitespace-nowrap" to={`/solicitudes?id=${row.solicitudId}`} aria-label={`Ver solicitud ${row.solicitudReferencia}`}><ClipboardCheck size={14} aria-hidden="true" />Ver solicitud</ButtonLink>}
        </div> },
      ]} pagination={{ mode: "server", page, pageSize: 20, total: query.data?.meta.total ?? 0, onPageChange: next => update({ pagina: next > 1 ? String(next) : null }) }} />
  </div>;
}
