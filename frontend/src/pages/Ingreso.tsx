import { Link } from "react-router-dom";
import { useAuthStore } from "@/stores/authStore";
import { needsAuthorization } from "@/lib/authorization";
import { DateCell } from "@/components/ui/DateCell";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { useState } from "react";
import { Plus, ArrowDownToLine } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { IngressWizardDialog } from "@/components/ingress/IngressWizardDialog";
import { useCursorList } from "@/lib/useCursorList";
import { compareDecimal, currency } from "@/lib/formatters";
interface Movimiento {
    id: string;
    fecha: string;
    productoNombre?: string;
    cantidad: number;
    costoUnitario?: string;
    referencia?: string;
    tipo: string;
    saldo: number;
}
export default function Ingreso() {
    const isAdmin = useAuthStore(state => state.user?.rol === "ADMIN");
    // Until the policy is known, assume the default: operators need authorization.
    const queued = useAuthStore(state => needsAuthorization(state.user, "INGRESO") ?? true);
    const [open, setOpen] = useState(false);
    const history = useCursorList<Movimiento>(["reports", "movements", "ingreso"], "/reports/movements?type=INGRESO", data => data, isAdmin);
    return (<div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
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
          <h2 className="text-sm font-semibold text-gray-700">Historial de ingresos</h2>
        </div>
        {isAdmin ? <DataTable embedded {...history.tableProps} rowKey={m => m.id} mobileCard={m => <>
          <dl className="space-y-3">
            <div><dt className="text-xs text-gray-600">Fecha</dt><dd className="font-semibold"><DateCell iso={m.fecha} /></dd></div>
            <div><dt className="text-xs text-gray-600">Producto</dt><dd className="font-semibold">{m.productoNombre ?? "Producto sin nombre"}</dd></div>
            <div><dt className="text-xs text-gray-600">Tipo</dt><dd>{m.tipo}</dd></div>
            <div><dt className="text-xs text-gray-600">Cantidad (uds)</dt><dd>{m.cantidad > 0 ? `+${m.cantidad}` : m.cantidad}</dd></div>
            <div><dt className="text-xs text-gray-600">Saldo</dt><dd>{m.saldo}</dd></div>
          </dl>
          <details className="mt-3"><summary className="text-sm cursor-pointer pointer-coarse:min-h-11 content-center">Ver detalles</summary><dl className="mt-3 space-y-3">
            <div><dt className="text-xs text-gray-600">Costo unit.</dt><dd>{currency(m.costoUnitario ?? "0")}</dd></div>
            <div><dt className="text-xs text-gray-600">Referencia</dt><dd>{m.referencia ?? "—"}</dd></div>
          </dl></details>
        </>} empty={<EmptyState title="Sin ingresos registrados aún."/>} columns={[{ id: "c0", header: "Fecha", priority: "primary", cell: (m) => <><DateCell iso={m.fecha} /></> }, { id: "c1", header: "Producto", priority: "primary", cell: (m) => <>{m.productoNombre ?? "Producto sin nombre"}</> }, { id: "c2", header: "Cantidad (uds)", priority: "secondary", cell: (m) => <>{m.cantidad > 0 ? `+${m.cantidad}` : m.cantidad}</> }, { id: "c3", header: "Costo unit.", priority: "detail", cell: (m) => <>{currency(m.costoUnitario ?? "0")}</>, compare: (a, b) => compareDecimal(a.costoUnitario ?? "0", b.costoUnitario ?? "0") }, { id: "c4", header: "Referencia", priority: "detail", cell: (m) => <>{m.referencia ?? "—"}</> }]}/> : !queued ? <EmptyState title="Tus ingresos se registran directamente" description="No necesitan autorización. Revisa las existencias en Inventario." action={<Link className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 inline-flex items-center" to="/inventario">Ir a Inventario</Link>}/> : <EmptyState title="Tus ingresos requieren autorización" description="Consulta el estado de tus solicitudes." action={<Link className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 inline-flex items-center" to="/mis-solicitudes">Ver mis solicitudes</Link>}/>}
      </div>

      <IngressWizardDialog open={open} onClose={() => setOpen(false)}/>
    </div>);
}
