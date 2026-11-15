import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X, ShoppingCart, AlertTriangle, CheckCircle2 } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import { Button } from "@/components/ui/Button";
import { api, ApiError } from "@/lib/api";
import { currency, decimalAdd, decimalMul, lotLabel, type LotLabelData } from "@/lib/formatters";
import { useCartStore } from "@/stores/cartStore";
import { toast } from "@/components/ui/Toast";

type StoredLine = ReturnType<typeof useCartStore.getState>["items"][number];
type DispatchLine = Omit<StoredLine, "lotes"> & {
  cantidadSolicitada?: number;
  lotes: Array<StoredLine["lotes"][number] & LotLabelData & { unidadesPorCaja?: number; cantidadPresentacion?: number }>;
};
const lineCost = (item: StoredLine) => item.lotes.reduce(
  (sum, lot) => decimalAdd(sum, decimalMul(lot.costoUnitario, lot.cantidad)), "0",
);

function CartLine({ item, cartId, onRemoved, onError }: {
  item: DispatchLine; cartId: string; onRemoved: (lineId: string) => void; onError: (error: Error) => void;
}) {
  const removeMutation = useMutation({
    mutationFn: () => api.delete(`/dispatch-carts/${cartId}/items/${item.lineId}`),
    onSuccess: () => onRemoved(item.lineId),
    onError,
  });
  const costoLinea = lineCost(item);
  return (
    <div className="p-3 rounded-btn border transition-colors border-gray-100 bg-gray-50">
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-gray-800 break-words">{item.productoNombre}</p>
          <p className="text-xs text-gray-500 mt-0.5">
            {item.cantidadSolicitada != null ? `${item.cantidadSolicitada} ${item.unit === "caja" ? "cajas" : "unidades"} solicitadas · ` : ""}{item.cantidad} unidades resueltas
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-sm font-semibold text-gray-800">{currency(costoLinea)}</p>
          <button
            onClick={() => removeMutation.mutate()}
            disabled={removeMutation.isPending}
            className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-[11px] text-gray-400 hover:text-red-600 transition-colors mt-0.5"
          >
            Quitar
          </button>
        </div>
      </div>

      <ul className="mt-2 text-xs text-gray-500 space-y-1">
        {item.lotes.map((lot) => <li key={lot.loteId}>
          {lotLabel(lot)}: {lot.cantidad} unidades
          {lot.unidadesPorCaja != null && ` · ${lot.unidadesPorCaja} uds/caja`}
          {lot.cantidadPresentacion != null && ` · ${lot.cantidadPresentacion} ${item.unit === "caja" ? "cajas" : "unidades"}`}
          {` · ${currency(lot.costoUnitario)} por unidad`}
        </li>)}
      </ul>
    </div>
  );
}

// ── Cart drawer ───────────────────────────────────────────────────────────────

interface Props {
  open: boolean;
  onClose: () => void;
}

export function CartDrawer({ open, onClose }: Props) {
  const qc = useQueryClient();
  const [destino, setDestino] = useState("");
  const [observaciones, setObservaciones] = useState("");
  const { cartId, items, removeItem, clearCart } = useCartStore();

  const { setCartId, setItems } = useCartStore();
  const totalCosto = items.reduce((sum, item) => decimalAdd(sum, lineCost(item)), "0");
  const totalUnidades = items.reduce((sum, item) => sum + item.cantidad, 0);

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
    mutationFn: () => api.post<{ data: { requiresAuthorization: boolean } }>(`/dispatch-carts/${cartId}/checkout`, { destino: destino.trim(), observaciones: observaciones.trim() || null }),
    onSuccess: (res) => {
      const data = res.data;
      clearCart();
      setDestino("");
      setObservaciones("");
      qc.invalidateQueries({ queryKey: ["despachos"] });
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["reports"] });
      qc.invalidateQueries({ queryKey: ["alerts"] });
      onClose();
      if (data.requiresAuthorization) {
        toast.info("Despacho enviado para autorización del administrador");
      } else {
        toast.success("Despacho confirmado exitosamente");
      }
    },
    onError: handleError,
  });

  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/30 duration-200 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 motion-reduce:animate-none" />
        <Dialog.Content className="fixed right-0 top-0 bottom-0 z-50 w-full max-w-sm bg-white shadow-2xl flex flex-col max-h-dvh overflow-hidden duration-200 motion-reduce:animate-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:slide-in-from-right data-[state=closed]:slide-out-to-right focus:outline-none">
          {/* Header */}
          <div className="shrink-0 flex flex-wrap items-center justify-between px-5 py-4 border-b border-gray-100">
            <div className="flex items-center gap-2">
              <ShoppingCart size={16} className="text-[hsl(var(--primary))]" />
              <Dialog.Title className="text-sm font-semibold text-gray-800">Carrito de despacho</Dialog.Title>
              {items.length > 0 && (
                <span className="text-[11px] font-bold bg-[hsl(var(--primary))] text-white rounded-full px-1.5 py-0.5 leading-none">
                  {items.length}
                </span>
              )}
            </div>
            <button aria-label="Cerrar carrito" onClick={onClose} className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100">
              <X size={16} />
            </button>
            {remaining != null && (
              <p className="w-full mt-1 text-xs text-gray-500">
                Reservado por {String(Math.floor(remaining / 60)).padStart(2, "0")}:{String(remaining % 60).padStart(2, "0")}
              </p>
            )}
          </div>

          {/* Items */}
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 space-y-2" data-testid="cart-body">
          <Dialog.Description className=" text-xs text-gray-500">Revisa las cantidades y los lotes antes de confirmar.</Dialog.Description>
          {cartError && <p role="alert" className=" text-sm text-red-600">{cartError instanceof ApiError ? cartError.problem.detail : "No se pudo verificar el carrito."}</p>}
            {items.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-center">
                <ShoppingCart size={32} className="text-gray-200 mb-3" />
                <p className="text-sm text-gray-400">El carrito está vacío</p>
                <p className="text-xs text-gray-300 mt-1">Selecciona productos para despachar</p>
              </div>
            ) : (
              items.map((item) =>
                cartId ? (
                  <CartLine
                    key={item.lineId}
                    item={item}
                    cartId={cartId}
                    onRemoved={(id) => { removeItem(id); qc.invalidateQueries({ queryKey: ["dispatch-cart", cartId] }); }}
                    onError={handleError}
                  />
                ) : null,
              )
            )}
            {items.length > 0 && <div className="space-y-3 pt-3">
              {expired && (
                <div className="flex items-center gap-2 text-xs text-red-600 bg-red-50 border border-red-100 rounded-btn px-3 py-2">
                  <AlertTriangle size={13} />
                  Algunas reservas expiraron. Agrega los productos de nuevo.
                </div>
              )}

              <label className="block text-sm">Destino (obligatorio)
                <input required maxLength={160} value={destino} onChange={e => setDestino(e.target.value)} className="mt-1 block w-full border rounded-btn p-2 text-base md:text-sm pointer-coarse:min-h-11" />
              </label>
              <label className="block text-sm">Observaciones
                <textarea maxLength={500} value={observaciones} onChange={e => setObservaciones(e.target.value)} className="mt-1 block w-full border rounded-btn p-2 text-base md:text-sm pointer-coarse:min-h-11" />
              </label>
              <button
                onClick={() => resetMutation.mutate()}
                disabled={resetMutation.isPending || checkoutMutation.isPending}
                className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 w-full text-xs text-gray-400 hover:text-red-600 transition-colors py-1"
              >
                Vaciar carrito
              </button>
            </div>}
          </div>

          {/* Footer summary + checkout */}
          {items.length > 0 && (
            <div data-testid="cart-footer" className="shrink-0 border-t border-gray-100 px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-3">
              <div className="flex items-center justify-between text-sm">
                <span className="text-gray-500">Total unidades</span>
                <span className="font-semibold text-gray-800">{totalUnidades}</span>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-gray-500">Costo total</span>
                <span className="text-xl font-bold text-[hsl(var(--primary))]">{currency(totalCosto)}</span>
              </div>

              <Button
                variant="accent"
                className="w-full"
                onClick={() => checkoutMutation.mutate()}
                loading={checkoutMutation.isPending}
                disabled={!destino.trim() || expired || !!cartError || resetMutation.isPending || resetMutation.isError || items.length === 0}
              >
                <CheckCircle2 size={16} />
                Confirmar despacho
              </Button>


            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
