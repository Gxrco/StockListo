import { useDialogPresence, DIALOG_EXIT_MS } from "@/lib/useDialogPresence";
import { SearchSelect } from "@/components/ui/SearchSelect";
import { fetchProductOptions, fetchUserOptions, optionKey, optionLabel, productLabel, type NamedOption, type ProductOption } from "@/lib/useRemoteOptions";
import { useEffect, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { DataTable } from "@/components/ui/DataTable";
import { Select } from "@/components/ui/Select";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusChip } from "@/components/ui/StatusChip";
import { toast } from "@/components/ui/Toast";
import { SolicitudDrawer } from "@/components/solicitudes/SolicitudDrawer";
import { RequestActions } from "@/components/solicitudes/RequestActions";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { ExportMenu } from "@/components/ui/ExportMenu";
import { Switch } from "@/components/ui/Switch";
import { DateCell } from "@/components/ui/DateCell";
import { Eye, X } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { downloadSolicitudesCsv } from "@/components/solicitudes/downloadCsv";
import { solicitudEstados, solicitudEstado, solicitudTipos, type SolicitudHeader } from "@/components/solicitudes/types";
import { api, ApiError } from "@/lib/api";
import { currency, formatDate } from "@/lib/formatters";
import { useAuthStore } from "@/stores/authStore";

interface Named { id: string; nombre: string }
const emptyFilters = { tipo: "", estado: "", solicitante: "", proveedor: "", producto: "", desde: "", hasta: "", numeroFactura: "" };
const pendingFilters = { ...emptyFilters, estado: "PENDIENTE" };
type Filters = typeof emptyFilters;
const filterLabels: Record<keyof Filters, string> = { tipo: "Tipo", estado: "Estado", solicitante: "Solicitante", proveedor: "Proveedor", producto: "Producto", desde: "Desde", hasta: "Hasta", numeroFactura: "Factura" };

export default function Solicitudes() {
  const user = useAuthStore(s => s.user);
  const isAdmin = user?.rol === "ADMIN";
  const [selectedProduct, setSelectedProduct] = useState<ProductOption | null>(null);
  const [selectedUser, setSelectedUser] = useState<NamedOption | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const mine = !isAdmin || searchParams.get("vista") === "mias";
  // An admin comes here to resolve requests: start on the pending ones, unless there are none.
  const [startPending, setStartPending] = useState(!mine);
  const [draft, setDraft] = useState(() => mine ? emptyFilters : pendingFilters);
  const [applied, setFilters] = useState(emptyFilters);
  const filters = startPending ? pendingFilters : applied;
  const [page, setPage] = useState(1);
  const selectedId = searchParams.get("id");
  const detail = useDialogPresence(selectedId);
  const [advanced, setAdvanced] = useState("basic");
  const openDetail = (id: string) => setSearchParams(current => { const next = new URLSearchParams(current); next.set("id", id); return next; }, { preventScrollReset: true });
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  const [exporting, setExporting] = useState(false);
  const [dateError, setDateError] = useState("");
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value && (key !== "solicitante" || isAdmin)) params.set(key, value);
  }
  if (isAdmin && mine && user) params.set("solicitante", user.id);
  const filterQuery = params.toString();
  const query = useQuery({
    queryKey: ["solicitudes", user?.id, user?.rol, filterQuery, page],
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[1] === user?.id && previousQuery?.queryKey[2] === user?.rol ? keepPreviousData(previous) : undefined,
    queryFn: () => api.get<{ data: SolicitudHeader[]; meta: { total: number } }>(`/solicitudes?${filterQuery}${filterQuery ? "&" : ""}page=${page}&limit=20`),
  });
  const rows = query.data?.data ?? [];
  const nothingPending = startPending && !query.isPlaceholderData && query.data?.meta.total === 0;
  useEffect(() => {
    if (!nothingPending) return;
    setStartPending(false);
    setDraft(current => ({ ...current, estado: "" }));
  }, [nothingPending]);
  const suppliers = useQuery({ queryKey: ["suppliers"], queryFn: () => api.get<{ data: Named[] }>("/suppliers") });
  const supplierName = (id: string) => suppliers.data?.data.find(s => s.id === id)?.nombre ?? id;
  const authorName = (id: string) => user?.id === id ? user.nombre : (selectedUser?.id === id ? selectedUser.nombre : undefined) ?? `Usuario ${id}`;
  const optionError = suppliers.error;
  const change = (key: keyof typeof emptyFilters, value: string) => setDraft(current => ({ ...current, [key]: value }));
  const applyFilters = (next: Filters) => { setStartPending(false); setFilters(next); setPage(1); };
  const filterValue = (key: keyof Filters, value: string) =>
    key === "tipo" ? solicitudTipos[value] ?? value
    : key === "estado" ? solicitudEstado(value).label
    : key === "proveedor" ? supplierName(value)
    : key === "solicitante" ? selectedUser?.nombre ?? value
    : key === "producto" ? selectedProduct?.nombre ?? value
    : key === "desde" || key === "hasta" ? formatDate(value) : value;
  const activeFilters = (Object.keys(filterLabels) as (keyof Filters)[]).filter(key => filters[key] && (key !== "solicitante" || !mine));
  const draftChanged = (Object.keys(draft) as (keyof Filters)[]).some(key => draft[key] !== filters[key]);
  const canClear = draftChanged || Object.values(filters).some(Boolean);
  // These buttons leave the page once used: keep the keyboard inside the filters.
  const filterForm = useRef<HTMLFormElement>(null);
  const keepFocus = () => { if (document.activeElement instanceof HTMLButtonElement) filterForm.current?.querySelector("select")?.focus(); };
  function removeFilter(key: keyof Filters) {
    if (key === "producto") setSelectedProduct(null);
    if (key === "solicitante") setSelectedUser(null);
    change(key, "");
    applyFilters({ ...filters, [key]: "" });
  }
  async function exportReport(format: string) {
    setExporting(true);
    try { await downloadSolicitudesCsv(new URLSearchParams(filterQuery), format === "xlsx" ? "xlsx" : "csv"); }
    catch (error) { toast.error(error instanceof ApiError ? error.problem.detail : "No se pudo exportar el reporte."); }
    finally { setExporting(false); }
  }
  return <div className="min-w-0 space-y-4 [&_th]:text-gray-600 [&_.text-gray-400]:text-gray-600 [&_.text-gray-500]:text-gray-600">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-xl font-bold text-gray-800">Solicitudes</h1>
        <p className="mt-1 text-sm text-gray-600">{isAdmin ? "Reporte de todas las solicitudes de autorización." : "Reporte de tus solicitudes de autorización."}</p></div>
      {isAdmin && <div className="ml-auto flex flex-col items-end gap-2">
        <ExportMenu formats={[{ id: "csv", label: "CSV" }, { id: "xlsx", label: "Excel" }]} loading={exporting} onExport={exportReport} />
        <Switch label="Mis solicitudes" checked={mine} onCheckedChange={checked => { setSearchParams(current => { const next = new URLSearchParams(current); if (checked) next.set("vista", "mias"); else next.delete("vista"); return next; }, { preventScrollReset: true }); if (startPending) { setStartPending(false); setDraft(current => ({ ...current, estado: "" })); } setPage(1); }} />
      </div>}
    </div>
    <form ref={filterForm} aria-label="Filtros de solicitudes" className="space-y-4 rounded-card border border-gray-200 p-4" onSubmit={event => {
      event.preventDefault();
      if (draft.desde && draft.hasta && draft.desde > draft.hasta) { setDateError("Desde debe ser anterior o igual a Hasta."); return; }
      // Supplier and invoice only exist on ingresses, and their fields are hidden for the other types.
      const invoice = !draft.tipo || draft.tipo === "INGRESO";
      setDateError(""); applyFilters({ ...draft, solicitante: isAdmin ? draft.solicitante : "", ...(invoice ? {} : { proveedor: "", numeroFactura: "" }) }); keepFocus();
    }}>
      <div className="grid min-w-0 grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_auto]">
      <div className="justify-self-end xl:col-start-2 xl:row-start-1"><SegmentedControl aria-label="Modo de filtros" value={advanced} onChange={setAdvanced} options={[{ value: "basic", label: "Básico" }, { value: "advanced", label: "Avanzado" }]} /></div>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:col-start-1 xl:row-start-1">
        <Select label="Tipo" value={draft.tipo} onChange={e => change("tipo", e.target.value)} options={[{ value: "", label: "Todos los tipos" }, ...Object.entries(solicitudTipos).map(([value, label]) => ({ value, label }))]} />
        <Select label="Estado" value={draft.estado} onChange={e => change("estado", e.target.value)} options={[{ value: "", label: "Todos los estados" }, ...Object.entries(solicitudEstados).map(([value, { label }]) => ({ value, label }))]} />
        {advanced === "advanced" && <div className="contents [&>*]:animate-in [&>*]:fade-in-0 [&>*]:slide-in-from-top-1 [&>*]:duration-200 motion-reduce:[&>*]:animate-none">
        {isAdmin && <SearchSelect label="Solicitante" fetchPage={fetchUserOptions} getKey={optionKey} getLabel={optionLabel} value={selectedUser} onChange={value => { setSelectedUser(value); change("solicitante", value?.id ?? ""); }} placeholder="Todos los solicitantes" />}
        {(!draft.tipo || draft.tipo === "INGRESO") && <>
        <Select label="Proveedor" value={draft.proveedor} onChange={e => change("proveedor", e.target.value)} options={[{ value: "", label: "Todos los proveedores" }, ...(suppliers.data?.data ?? []).map(s => ({ value: s.id, label: s.nombre }))]} />
        <Input label="Factura" value={draft.numeroFactura} onChange={e => change("numeroFactura", e.target.value)} />
        </>}
        <SearchSelect label="Producto" fetchPage={fetchProductOptions} getKey={optionKey} getLabel={productLabel} value={selectedProduct} onChange={value => { setSelectedProduct(value); change("producto", value?.id ?? ""); }} placeholder="Todos los productos" />
        <Input label="Desde" type="date" value={draft.desde} onChange={e => change("desde", e.target.value)} />
        <Input label="Hasta" type="date" value={draft.hasta} onChange={e => change("hasta", e.target.value)} />
        </div>}
      </div>
      </div>
      {dateError && <p role="alert" className="text-sm text-red-700">{dateError}</p>}
      {optionError && <div role="alert" className="space-y-2 text-sm text-red-700"><p>No se pudieron cargar algunas opciones de los filtros.</p><Button type="button" variant="outline" onClick={() => { void suppliers.refetch(); }}>Reintentar filtros</Button></div>}
      {canClear && <div className="flex flex-wrap gap-2">{draftChanged && <Button type="submit">Aplicar filtros</Button>}<Button type="button" variant="outline" onClick={() => { keepFocus(); setSelectedProduct(null); setSelectedUser(null); setDraft(emptyFilters); applyFilters(emptyFilters); setDateError(""); }}>Limpiar filtros</Button></div>}
    </form>
    {activeFilters.length > 0 && <div role="group" aria-label="Filtros activos" className="flex flex-wrap items-center gap-2 text-sm text-gray-600">
      <span>Mostrando solo</span>
      {activeFilters.map(key => <button key={key} type="button" aria-label={`Quitar filtro ${filterLabels[key]}: ${filterValue(key, filters[key])}`} onClick={() => removeFilter(key)}
        className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-[hsl(var(--border))] bg-white px-3 py-1 text-xs text-gray-700 transition-colors hover:bg-gray-50 pointer-coarse:min-h-11">
        <span className="truncate">{filterLabels[key]}: {filterValue(key, filters[key])}</span><X size={12} aria-hidden="true" className="shrink-0" /></button>)}
    </div>}
    <DataTable rows={rows} rowKey={r => r.id} refreshing={query.isPlaceholderData} loading={query.isLoading || nothingPending || (query.isPlaceholderData && query.data?.data.length === 0)} error={query.error} onRetry={() => void query.refetch()}
      empty={<EmptyState title="Sin solicitudes" description="No hay solicitudes para los filtros aplicados." />}
      pagination={{ mode: "server", page, pageSize: 20, total: query.data?.meta.total ?? 0, onPageChange: setPage }} columns={[
        { id: "numero", header: "Solicitud", priority: "primary", cell: r => r.referencia },
        { id: "tipo", header: "Tipo", priority: "secondary", cell: r => solicitudTipos[r.tipo] ?? r.tipo },
        { id: "estado", header: "Estado", priority: "secondary", cell: r => <div className="flex flex-wrap gap-1"><StatusChip {...solicitudEstado(r.estado)} />{r.autoaprobada && <StatusChip variant="warning" label="Autoaprobada" />}</div> },
        { id: "solicitante", header: "Solicitante", priority: "detail", cell: r => r.solicitanteNombre ?? r.solicitanteId },
        ...(rows.some(r => r.proveedorId || r.numeroFactura) ? [{ id: "proveedor", header: "Proveedor / factura", priority: "secondary" as const, cell: (r: SolicitudHeader) => <><p>{r.proveedorId ? supplierName(r.proveedorId) : "—"}</p><p>{r.numeroFactura ?? "—"}</p></> }] : []),
        { id: "unidades", header: "Unidades", priority: "secondary", cell: r => r.totalUnidades },
        { id: "costo", header: "Costo total", priority: "detail", cell: r => r.totalCosto === null ? "—" : currency(r.totalCosto) },
        { id: "creada", header: "Creada", priority: "secondary", cell: r => <DateCell iso={r.createdAt} /> },
        ...(rows.some(r => r.fechaResolucion) ? [{ id: "resuelta", header: "Resuelta", priority: "detail" as const, cell: (r: SolicitudHeader) => r.fechaResolucion ? <DateCell iso={r.fechaResolucion} /> : "—" }] : []),
        ...(rows.some(r => r.estado === "DEVUELTA") ? [{ id: "correccion", header: "Corrección", priority: "detail" as const, cell: (r: SolicitudHeader) => r.estado === "DEVUELTA" ? <p className="max-w-80 whitespace-pre-wrap break-words text-amber-900">{r.comentarioDevolucion}</p> : "—" }] : []),
        { id: "acciones", header: "Acciones", priority: "secondary", cell: r => <div className="flex gap-2"><Button variant="ghost" size="sm" className="w-8 p-0" aria-label={`Revisar ${r.referencia}`} onClick={event => { detailTrigger.current = event.currentTarget; openDetail(r.id); }}><Eye size={18} aria-hidden="true" /></Button><RequestActions request={r} /></div> },
      ]} />
    {detail.item && <SolicitudDrawer key={detail.key} open={detail.open} id={detail.item} onClose={() => { setSearchParams(current => { const next = new URLSearchParams(current); next.delete("id"); return next; }, { preventScrollReset: true }); setTimeout(() => detailTrigger.current?.focus(), DIALOG_EXIT_MS); }} supplierName={supplierName} authorName={authorName} />}
  </div>;
}
