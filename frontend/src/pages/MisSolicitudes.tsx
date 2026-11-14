import { useInfiniteQuery } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { currency, formatDateTime } from "@/lib/formatters";
import { StatusChip } from "@/components/ui/StatusChip";

type Solicitud = {
  id: string;
  tipo: "INGRESO_PENDIENTE" | "DESPACHO_PENDIENTE";
  estado: "PENDIENTE" | "APROBADA" | "RECHAZADA";
  createdAt: string;
  productoNombre: string | null;
  detalle: string;
  totalUnidades: number | null;
  totalCosto: string | null;
  resolutorNombre: string | null;
  fechaResolucion: string | null;
  motivoResolucion: string | null;
};
type Page = { data: Solicitud[]; meta: { limit: number; nextCursor: string | null } };
const estados = {
  PENDIENTE: { variant: "warning", label: "Pendiente" },
  APROBADA: { variant: "success", label: "Aprobada" },
  RECHAZADA: { variant: "critical", label: "Rechazada" },
} as const;

export default function MisSolicitudes() {
  const query = useInfiniteQuery({
    queryKey: ["alerts", "mine"],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api.get<Page>(`/alerts/mine?limit=50${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`),
    getNextPageParam: (page) => page.meta.nextCursor ?? undefined,
    refetchInterval: 30_000,
  });
  const rows = query.data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-gray-800">Mis solicitudes</h1>
          <p className="text-xs text-gray-500 mt-1">Consulta el estado de tus ingresos y despachos.</p>
        </div>
        <button onClick={() => void query.refetch()} disabled={query.isFetching} className="text-sm text-green-700 disabled:opacity-50">Actualizar</button>
      </div>
      {query.isError && (
        <div role="alert" className="rounded-card border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <p>{query.error instanceof ApiError ? query.error.problem.detail : "No se pudieron cargar las solicitudes."}</p>
          <button onClick={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())} className="mt-2 underline">Reintentar</button>
        </div>
      )}
      <div className="bg-white rounded-card border border-gray-100 shadow-sm overflow-hidden">
        {query.isPending ? <p role="status" className="p-10 text-center text-sm text-gray-500">Cargando solicitudes...</p>
          : rows.length === 0 ? !query.isError && <p className="p-10 text-center text-sm text-gray-500">Aún no has enviado solicitudes.</p>
          : <div className="overflow-x-auto"><table className="w-full text-sm text-left">
            <thead className="bg-gray-50 text-xs text-gray-500"><tr>
              {["Fecha", "Operación", "Productos y detalle", "Unidades", "Costo total", "Estado", "Resolución"].map((label) => <th key={label} scope="col" className="px-4 py-3">{label}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-gray-100">{rows.map((row) => <tr key={row.id}>
              <td className="px-4 py-3 whitespace-nowrap">{formatDateTime(row.createdAt)}</td>
              <td className="px-4 py-3">{row.tipo === "INGRESO_PENDIENTE" ? "Ingreso" : "Despacho"}</td>
              <td className="px-4 py-3"><p className="font-medium">{row.productoNombre ?? "Sin resumen de productos"}</p><p className="text-xs text-gray-500 mt-1">{row.detalle}</p></td>
              <td className="px-4 py-3">{row.totalUnidades ?? "—"}</td>
              <td className="px-4 py-3 whitespace-nowrap">{row.totalCosto !== null ? currency(row.totalCosto) : "—"}</td>
              <td className="px-4 py-3"><StatusChip {...estados[row.estado]} /></td>
              <td className="px-4 py-3"><p>{row.resolutorNombre ?? "—"}</p>{row.fechaResolucion && <p className="text-xs text-gray-500">{formatDateTime(row.fechaResolucion)}</p>}{row.motivoResolucion && <p className="text-xs mt-1">Motivo: {row.motivoResolucion}</p>}</td>
            </tr>)}</tbody>
          </table></div>}
      </div>
      {query.hasNextPage && <button onClick={() => void query.fetchNextPage()} disabled={query.isFetching} className="text-sm text-green-700 disabled:opacity-50">{query.isFetchingNextPage ? "Cargando..." : "Cargar más"}</button>}
    </div>
  );
}
