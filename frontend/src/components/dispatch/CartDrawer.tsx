import { motionAllowed } from "@/lib/motion";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Textarea } from "@/components/ui/Textarea";
import { ModalTitle, ModalDescription } from "@/components/ui/Modal";
import { Input } from "@/components/ui/Input";
import { useNavigate } from "react-router-dom";
import { useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X, ShoppingCart, AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Trash2 } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import { Button } from "@/components/ui/Button";
import { api, ApiError } from "@/lib/api";
import { currency, decimalAdd, decimalMul, formatDate, lotName, type LotLabelData } from "@/lib/formatters";
import { useCartStore } from "@/stores/cartStore";
import { toast } from "@/components/ui/Toast";
import { useAuthStore } from "@/stores/authStore";
import { needsAuthorization } from "@/lib/authorization";

type StoredLine = ReturnType<typeof useCartStore.getState>["items"][number];
type DispatchLine = Omit<StoredLine, "lotes"> & {
  cantidadSolicitada?: number;
  lotes: Array<StoredLine["lotes"][number] & LotLabelData & { unidadesPorCaja?: number; cantidadPresentacion?: number }>;
};
const lineCost = (item: StoredLine) => item.lotes.reduce(
  (sum, lot) => decimalAdd(sum, decimalMul(lot.costoUnitario, lot.cantidad)), "0",
);

const plural = (count: number, word: "unidad" | "caja") => `${count} ${count === 1 ? word : word === "caja" ? "cajas" : "unidades"}`;

function CartLine({ item, cartId, onRemoved, onError }: {
  item: DispatchLine; cartId: string; onRemoved: (lineId: string) => void; onError: (error: Error) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const detailId = useId();
  const removeMutation = useMutation({
    mutationFn: () => api.delete(`/dispatch-carts/${cartId}/items/${item.lineId}`),
    onSuccess: () => onRemoved(item.lineId),
    onError,
  });
  const boxes = item.unit === "caja" && item.cantidadSolicitada != null;
  return (
    <li className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none overflow-hidden rounded-card border border-[hsl(var(--border))] bg-white">
      <div className="flex items-start gap-3 px-4 pb-2 pt-4">
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-semibold text-gray-800">{item.productoNombre}</p>
          <p className="mt-1 text-sm text-gray-600">{boxes && `${plural(item.cantidadSolicitada!, "caja")} · `}{plural(item.cantidad, "unidad")}</p>
          <Button type="button" variant="ghost" size="sm" className="-ml-3 mt-1 text-[hsl(var(--primary))]" aria-expanded={expanded} aria-controls={detailId} onClick={() => setExpanded(value => !value)}>
            {expanded ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
            {expanded ? "Ocultar lotes" : `Ver lotes (${item.lotes.length})`}
          </Button>
        </div>
        <p className="shrink-0 whitespace-nowrap py-1 text-sm font-semibold tabular-nums text-gray-800">{currency(lineCost(item))}</p>
        <Button type="button" variant="ghost" size="sm" aria-label={`Quitar ${item.productoNombre}`} title="Quitar" className="w-8 shrink-0 p-0 text-gray-500 hover:text-[hsl(var(--error))]"
          loading={removeMutation.isPending} disabled={removeMutation.isPending} onClick={() => removeMutation.mutate()}>
          {!removeMutation.isPending && <Trash2 size={16} aria-hidden="true" />}
        </Button>
      </div>
      {expanded && <div id={detailId} className="animate-in fade-in-0 duration-150 motion-reduce:animate-none border-t border-[hsl(var(--border))] bg-[hsl(var(--panel))] px-4 py-3">
        <table className="w-full text-left text-xs text-gray-700">
          <caption className="sr-only">Lotes de {item.productoNombre}</caption>
          <thead className="text-gray-600"><tr>
            <th scope="col" className="pb-2 pr-3 font-medium">Lote</th>
            <th scope="col" className="pb-2 pr-3 font-medium">Vencimiento</th>
            <th scope="col" className="pb-2 pr-3 font-medium">Cantidad</th>
            <th scope="col" className="pb-2 text-right font-medium">Costo</th>
          </tr></thead>
          <tbody>{item.lotes.map(lot => <tr key={lot.loteId} className="border-t border-[hsl(var(--border))] align-top">
            <td className="break-words py-2 pr-3 font-medium text-gray-800">{lotName(lot)}</td>
            <td className="py-2 pr-3">{lot.fechaVencimiento ? formatDate(lot.fechaVencimiento) : lot.fechaVencimiento === undefined ? "—" : "Sin vencimiento"}</td>
            <td className="py-2 pr-3"><p>{plural(lot.cantidad, "unidad")}</p>
              {(lot.unidadesPorCaja ?? 1) > 1 && <p className="text-gray-600">{boxes && lot.cantidadPresentacion != null ? `${plural(lot.cantidadPresentacion, "caja")} de ${lot.unidadesPorCaja}` : `Caja de ${lot.unidadesPorCaja}`}</p>}</td>
            <td className="py-2 text-right tabular-nums"><p className="whitespace-nowrap font-medium text-gray-800">{currency(decimalMul(lot.costoUnitario, lot.cantidad))}</p>
              {lot.cantidad > 1 && <p className="whitespace-nowrap text-gray-600">{currency(lot.costoUnitario)} c/u</p>}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </li>
  );
}

type CheckoutResult = { despachoId: string } & (
  { requiresAuthorization: true; solicitudId: string } | { requiresAuthorization: false; solicitudId?: null }
);

// ── Cart drawer ───────────────────────────────────────────────────────────────

interface Props {
  open: boolean;
  onClose: () => void;
}

export function CartDrawer({ open, onClose }: Props) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [checkoutResult, setCheckoutResult] = useState<CheckoutResult | null>(null);
  const [confirmationReady, setConfirmationReady] = useState(false);
  useEffect(() => {
    if (!checkoutResult) { setConfirmationReady(false); return; }
    const timer = window.setTimeout(() => setConfirmationReady(true), motionAllowed() ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [checkoutResult]);
  const drawerOpen = open && !checkoutResult;
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [destino, setDestino] = useState("");
  const [observaciones, setObservaciones] = useState("");
  const { cartId, items, removeItem, clearCart } = useCartStore();

  const { setCartId, setItems } = useCartStore();
  const totalCosto = items.reduce((sum, item) => decimalAdd(sum, lineCost(item)), "0");
  const totalUnidades = items.reduce((sum, item) => sum + item.cantidad, 0);
  const user = useAuthStore(state => state.user);
  const queued = needsAuthorization(user, "DESPACHO", totalUnidades, totalCosto) === true;

  const resetMutation = useMutation({
    mutationFn: async () => {
      if (cartId) {
        try { await api.delete(`/dispatch-carts/${cartId}`); }
        catch (e) { if (!(e instanceof ApiError && e.problem.type === "not_found")) throw e; }
      }
      const res = await api.post<{ data: { cartId: string } }>("/dispatch-carts");
      return res.data.cartId;
    },
    onSuccess: (id) => { setItems([]); setCartId(id); },
    onError: (e) => toast.error(e instanceof ApiError ? e.problem.detail : "No se pudo renovar el carrito. Intenta de nuevo."),
  });
  const [now, setNow] = useState(() => Date.now());
  const expiredCartRef = useRef<string | null>(null);
  const cartQuery = useQuery({
    queryKey: ["dispatch-cart", cartId],
    queryFn: () => api.get<{ data: { items: DispatchLine[]; expiresAt: number } }>(`/dispatch-carts/${cartId}`),
    enabled: !!cartId,
    refetchInterval: 5000,
    retry: false,
  });
  useEffect(() => {
    if (cartQuery.data) setItems(cartQuery.data.data.items);
  }, [cartQuery.data, setItems]);
  const cartError = cartQuery.error;
  const expiresAt = cartQuery.data?.data.expiresAt;
  const remaining = expiresAt == null ? null : Math.max(0, Math.ceil(expiresAt - now / 1000));
  useEffect(() => {
    if (expiresAt == null) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [cartId, expiresAt]);
  const expired = remaining === 0 || (cartError instanceof ApiError && cartError.problem.type === "not_found");
  const { mutate: resetCart, isPending: resettingCart, isError: resetFailed } = resetMutation;
  useEffect(() => {
    if (cartId && expired && !resettingCart && !resetFailed && expiredCartRef.current !== cartId) {
      expiredCartRef.current = cartId;
      toast.info("El carrito expiró; vuelve a agregar los productos.");
      resetCart();
    }
  }, [cartId, expired, resettingCart, resetFailed, resetCart]);
  const handleError = (e: Error) => {
    if (e instanceof ApiError) {
      if (e.problem.type === "not_found") resetMutation.mutate();
      if (["forbidden", "invalid_credentials"].includes(e.problem.type)) clearCart();
      toast.error(e.problem.detail);
    } else toast.error("No se pudo actualizar el carrito. Intenta de nuevo.");
  };

  const checkoutMutation = useMutation({
    mutationFn: () => api.post<{ data: CheckoutResult }>(`/dispatch-carts/${cartId}/checkout`, { destino: destino.trim(), observaciones: observaciones.trim() || null }),
    onSuccess: (res) => {
      const data = res.data;
      onClose();
      setCheckoutResult(data);
      clearCart();
      setDestino("");
      setObservaciones("");
      qc.invalidateQueries({ queryKey: ["despachos"] });
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["reports"] });
      qc.invalidateQueries({ queryKey: ["alerts"] });
    },
    onError: handleError,
  });

  return (
    <><Dialog.Root open={drawerOpen} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="data-[state=closed]:pointer-events-none fixed inset-0 z-40 bg-black/30 duration-200 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 motion-reduce:animate-none" />
        <Dialog.Content ref={node => { if (node) node.inert = !drawerOpen; }} onCloseAutoFocus={event => { if (checkoutResult) event.preventDefault(); }} className="data-[state=closed]:pointer-events-none fixed right-0 top-0 bottom-0 z-50 w-full sm:max-w-xl lg:max-w-4xl bg-white shadow-2xl flex flex-col max-h-dvh overflow-hidden ease-screen-modal data-[state=open]:duration-[280ms] data-[state=closed]:duration-200 motion-reduce:animate-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:slide-in-from-right data-[state=closed]:slide-out-to-right focus:outline-none">
          {/* Header */}
          <div className="shrink-0 flex flex-wrap items-center justify-between px-5 py-4 border-b border-gray-100">
            <div className="flex items-center gap-2">
              <ShoppingCart size={16} className="text-[hsl(var(--primary))]" />
              <ModalTitle>Carrito de despacho</ModalTitle>
            </div>
            <button aria-label="Cerrar carrito" onClick={onClose} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100">
              <X size={16} />
            </button>
            <ModalDescription className="sr-only">Revisa las cantidades y los lotes antes de confirmar.</ModalDescription>
            {remaining != null && (
              <p className="w-full mt-1 text-xs text-gray-600 tabular-nums">
                Reservado por {String(Math.floor(remaining / 60)).padStart(2, "0")}:{String(remaining % 60).padStart(2, "0")}
              </p>
            )}
          </div>

          {/* Phones and tablets: one scroll plus a pinned footer. From lg: products on the left, checkout always in view on the right. */}
          <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[minmax(0,1fr)_auto]">
          <div className="min-h-0 flex-1 overflow-y-auto lg:contents" data-testid="cart-body">
            <section aria-label="Productos del carrito" className={`space-y-3 p-5 lg:row-span-2 lg:min-h-0 lg:overflow-y-auto ${items.length === 0 ? "h-full lg:col-span-2" : ""}`}>
              {cartError && <p role="alert" className="text-sm text-red-600">{cartError instanceof ApiError ? cartError.problem.detail : "No se pudo verificar el carrito."}</p>}
              {items.length > 0 && expired && (
                <div className="flex items-center gap-2 text-xs text-red-600 bg-red-50 border border-red-100 rounded-btn px-3 py-2">
                  <AlertTriangle size={13} />
                  Algunas reservas expiraron. Agrega los productos de nuevo.
                </div>
              )}
              {items.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center text-center">
                  <ShoppingCart size={32} className="mb-3 text-gray-300" aria-hidden="true" />
                  <p className="text-sm text-gray-700">El carrito está vacío</p>
                  <p className="mt-1 text-xs text-gray-600">Selecciona productos para despachar</p>
                </div>
              ) : <>
                <div className="flex items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold text-gray-800">{items.length === 1 ? "1 producto" : `${items.length} productos`}</h2>
                  <Button variant="ghost" size="sm" className="text-[hsl(var(--error))]" loading={resetMutation.isPending}
                    onClick={() => setConfirmEmpty(true)} disabled={resetMutation.isPending || checkoutMutation.isPending}>Vaciar carrito</Button>
                </div>
                {cartId && <ul className="space-y-3">{items.map(item => <CartLine key={item.lineId} item={item} cartId={cartId}
                  onRemoved={(id) => { removeItem(id); qc.invalidateQueries({ queryKey: ["dispatch-cart", cartId] }); }}
                  onError={handleError} />)}</ul>}
              </>}
            </section>
            {items.length > 0 && <section aria-label="Datos del despacho" className="space-y-4 border-t border-[hsl(var(--border))] p-5 lg:min-h-0 lg:overflow-y-auto lg:border-l lg:border-t-0">
              <Input label="Destino" required maxLength={160} value={destino} onChange={e => setDestino(e.target.value)} />
              <Textarea label="Observaciones" maxLength={500} value={observaciones} onChange={e => setObservaciones(e.target.value)} />
            </section>}
          </div>

          {/* Totals + checkout */}
          {items.length > 0 && (
            <div data-testid="cart-footer" className="shrink-0 space-y-3 border-t border-[hsl(var(--border))] px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] lg:border-l">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm lg:flex-col lg:items-stretch lg:gap-y-3">
                <p className="flex items-baseline justify-between gap-2"><span className="text-gray-600">Total unidades</span><span className="font-semibold text-gray-800">{totalUnidades}</span></p>
                <p className="flex items-baseline justify-between gap-2"><span className="text-gray-600">Costo total</span><span className="text-xl font-bold text-[hsl(var(--primary))]">{currency(totalCosto)}</span></p>
              </div>

              {queued && <p className="rounded-btn bg-amber-50 px-3 py-2 text-xs text-amber-900">Este despacho necesita autorización. El stock no cambia hasta que un administrador lo apruebe.</p>}
              <Button
                variant="accent"
                className="w-full"
                onClick={() => checkoutMutation.mutate()}
                loading={checkoutMutation.isPending}
                disabled={!destino.trim() || expired || !!cartError || resetMutation.isPending || resetMutation.isError || items.length === 0}
              >
                <CheckCircle2 size={16} />
                {queued ? "Enviar a autorización" : "Confirmar despacho"}
              </Button>
              {!destino.trim() && <p className="text-center text-xs text-gray-600">Escribe el destino para continuar.</p>}
            </div>
          )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
    <ConfirmDialog open={drawerOpen && confirmEmpty} onClose={() => setConfirmEmpty(false)} destructive
      title="¿Vaciar el carrito?" description={`Se quitarán ${items.length === 1 ? "el producto" : `los ${items.length} productos`} y se liberarán sus reservas.`}
      confirmLabel="Vaciar carrito" onConfirm={() => { setConfirmEmpty(false); resetMutation.mutate(); }} />
    <ConfirmDialog
      open={!!checkoutResult && confirmationReady}
      onClose={() => setCheckoutResult(null)}
      title={checkoutResult?.requiresAuthorization ? "Despacho enviado a autorización" : "Despacho confirmado"}
      description={checkoutResult?.requiresAuthorization
        ? "Un administrador debe aprobarlo. Puedes seguirlo en Solicitudes."
        : "La nota quedó guardada en Notas de despacho, donde puedes imprimirla o registrar devoluciones."}
      confirmLabel={checkoutResult?.requiresAuthorization ? "Ver solicitud" : "Ver nota"}
      cancelLabel="Seguir despachando"
      onConfirm={() => {
        if (!checkoutResult) return;
        const path = checkoutResult.requiresAuthorization ? `/solicitudes?id=${checkoutResult.solicitudId}` : `/despachos/${checkoutResult.despachoId}`;
        setCheckoutResult(null); navigate(path);
      }}
    /></>
  );
}
