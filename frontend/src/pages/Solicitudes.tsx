import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { DataTable } from "@/components/ui/DataTable";
import { Select } from "@/components/ui/Select";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusChip } from "@/components/ui/StatusChip";
import { toast } from "@/components/ui/Toast";
import { SolicitudDrawer } from "@/components/solicitudes/SolicitudDrawer";
import { CorrectionDialog } from "@/components/solicitudes/CorrectionDialog";
import { downloadSolicitudesCsv } from "@/components/solicitudes/downloadCsv";
import { solicitudEstados, solicitudEstado, solicitudTipos, type SolicitudHeader } from "@/components/solicitudes/types";
import { api, ApiError } from "@/lib/api";
import { currency, formatDateTime } from "@/lib/formatters";
import { useAuthStore } from "@/stores/authStore";

interface Named { id: string; nombre: string }
const emptyFilters = { tipo: "", estado: "", solicitante: "", proveedor: "", producto: "", desde: "", hasta: "" };

// Product lists are paged; include every page so the report filter has no 50/500-row cap.
async function productOptions() {
  const rows: Named[] = [];
  let page = 1;
  while (true) {
    const result = await api.get<{ data: Named[]; meta: { pages: number } }>(`/products?perPage=500&page=${page}`);
    rows.push(...result.data);
    if (page >= result.meta.pages || result.data.length === 0) return { data: rows };
    page++;
  }
}

export default function Solicitudes() {
  const user = useAuthStore(s => s.user);
  const isAdmin = user?.rol === "ADMIN";
  const [draft, setDraft] = useState(emptyFilters);
  const [filters, setFilters] = useState(emptyFilters);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [correctionId, setCorrectionId] = useState<string | null>(null);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  const [exporting, setExporting] = useState(false);
  const [dateError, setDateError] = useState("");
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value && (key !== "solicitante" || isAdmin)) params.set(key, value);
  }
  const filterQuery = params.toString();
  const query = useQuery({
    queryKey: ["solicitudes", user?.id, user?.rol, filterQuery, page],
    queryFn: () => api.get<{ data: SolicitudHeader[]; meta: { total: number } }>(`/solicitudes?${filterQuery}${filterQuery ? "&" : ""}page=${page}&limit=20`),
  });
  const suppliers = useQuery({ queryKey: ["suppliers"], queryFn: () => api.get<{ data: Named[] }>("/suppliers") });
  const products = useQuery({ queryKey: ["solicitudes", "product-options"], queryFn: productOptions });
  const users = useQuery({ queryKey: ["solicitudes", "user-options", user?.id], queryFn: () => api.get<{ data: Named[] }>("/users"), enabled: isAdmin });
  const supplierName = (id: string) => suppliers.data?.data.find(s => s.id === id)?.nombre ?? id;
  const authorName = (id: string) => user?.id === id ? user.nombre : users.data?.data.find(u => u.id === id)?.nombre ?? `Usuario ${id}`;
  const optionError = suppliers.error || products.error || (isAdmin && users.error);
  const change = (key: keyof typeof emptyFilters, value: string) => setDraft(current => ({ ...current, [key]: value }));
  async function exportCsv() {
    setExporting(true);
    try { await downloadSolicitudesCsv(new URLSearchParams(filterQuery)); }
    catch (error) { toast.error(error instanceof ApiError ? error.problem.detail : "No se pudo exportar el reporte."); }
    finally { setExporting(false); }
  }
  return <div className="min-w-0 space-y-4 [&_th]:text-gray-600 [&_.text-gray-400]:text-gray-600 [&_.text-gray-500]:text-gray-600">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-xl font-bold text-gray-800">Solicitudes</h1>
        <p className="mt-1 text-sm text-gray-600">{isAdmin ? "Reporte de todas las solicitudes de autorización." : "Reporte de tus solicitudes de autorización."}</p></div>
      {isAdmin && <Button variant="outline" loading={exporting} onClick={() => void exportCsv()}>Exportar CSV</Button>}
    </div>
    <form aria-label="Filtros de solicitudes" className="space-y-4 rounded-card border border-gray-200 p-4" onSubmit={event => {
      event.preventDefault();
      if (draft.desde && draft.hasta && draft.desde > draft.hasta) { setDateError("Desde debe ser anterior o igual a Hasta."); return; }
      setDateError(""); setFilters({ ...draft, solicitante: isAdmin ? draft.solicitante : "" }); setPage(1);
    }}>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Select label="Tipo" value={draft.tipo} onChange={e => change("tipo", e.target.value)} options={[{ value: "", label: "Todos los tipos" }, ...Object.entries(solicitudTipos).map(([value, label]) => ({ value, label }))]} />
        <Select label="Estado" value={draft.estado} onChange={e => change("estado", e.target.value)} options={[{ value: "", label: "Todos los estados" }, ...Object.entries(solicitudEstados).map(([value, { label }]) => ({ value, label }))]} />
        {isAdmin && <Select label="Solicitante" value={draft.solicitante} onChange={e => change("solicitante", e.target.value)} options={[{ value: "", label: "Todos los solicitantes" }, ...(users.data?.data ?? []).map(u => ({ value: u.id, label: u.nombre }))]} />}
        <Select label="Proveedor" value={draft.proveedor} onChange={e => change("proveedor", e.target.value)} options={[{ value: "", label: "Todos los proveedores" }, ...(suppliers.data?.data ?? []).map(s => ({ value: s.id, label: s.nombre }))]} />
        <Select label="Producto" value={draft.producto} onChange={e => change("producto", e.target.value)} options={[{ value: "", label: "Todos los productos" }, ...(products.data?.data ?? []).map(p => ({ value: p.id, label: p.nombre }))]} />
        <Input label="Desde" type="date" value={draft.desde} onChange={e => change("desde", e.target.value)} />
        <Input label="Hasta" type="date" value={draft.hasta} onChange={e => change("hasta", e.target.value)} />
      </div>
      {dateError && <p role="alert" className="text-sm text-red-700">{dateError}</p>}
      {optionError && <div role="alert" className="space-y-2 text-sm text-red-700"><p>No se pudieron cargar algunas opciones de los filtros.</p><Button type="button" variant="outline" onClick={() => { void suppliers.refetch(); void products.refetch(); if (isAdmin) void users.refetch(); }}>Reintentar filtros</Button></div>}
      <div className="flex flex-wrap gap-2"><Button type="submit">Aplicar filtros</Button><Button type="button" variant="outline" onClick={() => { setDraft(emptyFilters); setFilters(emptyFilters); setDateError(""); setPage(1); }}>Limpiar filtros</Button></div>
      <p className="text-xs text-gray-600">El listado y la exportación usan los filtros aplicados. Las fechas corresponden a la creación (UTC).</p>
    </form>
    <DataTable rows={query.data?.data ?? []} rowKey={r => r.id} loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()}
      empty={<EmptyState title="Sin solicitudes" description="No hay solicitudes para los filtros aplicados." />}
      pagination={{ mode: "server", page, pageSize: 20, total: query.data?.meta.total ?? 0, onPageChange: setPage }} columns={[
        { id: "numero", header: "Solicitud", cell: r => <Button variant="ghost" size="sm" className="underline whitespace-nowrap" onClick={event => { detailTrigger.current = event.currentTarget; setSelectedId(r.id); }}>{r.referencia}</Button> },
        { id: "tipo", header: "Tipo", cell: r => solicitudTipos[r.tipo] ?? r.tipo },
        { id: "estado", header: "Estado", cell: r => <div className="flex flex-wrap gap-1"><StatusChip {...solicitudEstado(r.estado)} />{r.autoaprobada && <StatusChip variant="warning" label="Autoaprobada" />}</div> },
        { id: "solicitante", header: "Solicitante", cell: r => r.solicitanteNombre ?? r.solicitanteId },
        { id: "proveedor", header: "Proveedor / factura", cell: r => <><p>{r.proveedorId ? supplierName(r.proveedorId) : "—"}</p><p>{r.numeroFactura ?? "—"}</p></> },
        { id: "unidades", header: "Unidades", cell: r => r.totalUnidades },
        { id: "costo", header: "Costo total", cell: r => r.totalCosto === null ? "—" : currency(r.totalCosto) },
        { id: "creada", header: "Creada", cell: r => formatDateTime(r.createdAt) },
        { id: "resuelta", header: "Resuelta", cell: r => r.fechaResolucion ? formatDateTime(r.fechaResolucion) : "—" },
        { id: "correccion", header: "Corrección", cell: r => r.estado === "DEVUELTA" ? <div className="space-y-2"><p className="max-w-80 whitespace-pre-wrap break-words text-amber-900">{r.comentarioDevolucion}</p>{r.solicitanteId === user?.id && <Button size="sm" onClick={() => setCorrectionId(r.id)}>Corregir</Button>}</div> : "—" },
      ]} />
    {selectedId && <SolicitudDrawer key={selectedId} id={selectedId} onClose={() => { setSelectedId(null); setTimeout(() => detailTrigger.current?.focus(), 0); }} supplierName={supplierName} authorName={authorName} />}
    {correctionId && <CorrectionDialog key={correctionId} id={correctionId} onClose={() => setCorrectionId(null)} />}
  </div>;
}
