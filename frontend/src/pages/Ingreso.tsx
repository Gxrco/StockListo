import { Link } from "react-router-dom";
import { useAuthStore } from "@/stores/authStore";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { useState } from "react";
import { Plus, ArrowDownToLine } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { IngressWizardDialog } from "@/components/ingress/IngressWizardDialog";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { compareDecimal, currency, formatDateTime } from "@/lib/formatters";
interface Movimiento {
    id: string;
    fecha: string;
    productoNombre?: string;
    cantidad: number;
    costoUnitario?: string;
    referencia?: string;
}
export default function Ingreso() {
    const isAdmin = useAuthStore(state => state.user?.rol === "ADMIN");
    const [open, setOpen] = useState(false);
    const { data, isLoading, error, refetch } = useQuery({
        queryKey: ["reports", "movements", "ingreso"],
        queryFn: () => api.get<{
            data: Movimiento[];
        }>("/reports/movements?type=INGRESO"),
        enabled: isAdmin,
        staleTime: 10000,
    });
    const movements = data?.data ?? [];
    return (<div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-gray-800">Ingreso de producto</h1>
          <p className="text-sm text-gray-400 mt-0.5">Registra nuevos lotes al inventario</p>
        </div>
        <Button variant="accent" onClick={() => setOpen(true)}>
          <Plus size={16}/>
          Nuevo ingreso
        </Button>
      </div>

      <div className="bg-white rounded-card shadow-sm border border-gray-100 overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-100 flex items-center gap-2">
          <ArrowDownToLine size={15} className="text-[hsl(var(--primary))]"/>
          <h2 className="text-sm font-semibold text-gray-700">Últimos ingresos</h2>
        </div>
        {isAdmin ? <DataTable rows={movements} rowKey={m => m.id} loading={isLoading} error={error} onRetry={() => void refetch()} empty={<EmptyState title="Sin ingresos registrados aún."/>} pagination={{ mode: "client", pageSize: 20 }} columns={[{ id: "c0", header: "Fecha", cell: (m) => <>{formatDateTime(m.fecha)}</> }, { id: "c1", header: "Producto", cell: (m) => <>{m.productoNombre ?? "Producto sin nombre"}</> }, { id: "c2", header: "Cantidad (uds)", cell: (m) => <>{m.cantidad}</> }, { id: "c3", header: "Costo unit.", cell: (m) => <>{currency(m.costoUnitario ?? 0)}</>, compare: (a, b) => compareDecimal(a.costoUnitario ?? "0", b.costoUnitario ?? "0") }, { id: "c4", header: "Referencia", cell: (m) => <>{m.referencia ?? "—"}</> }]}/> : <EmptyState title="Tus ingresos requieren autorización" description="Consulta el estado de tus solicitudes." action={<Link to="/mis-solicitudes">Ver mis solicitudes</Link>}/>}
      </div>

      <IngressWizardDialog open={open} onClose={() => setOpen(false)}/>
    </div>);
}
