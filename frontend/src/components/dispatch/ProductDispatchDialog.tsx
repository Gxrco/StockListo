import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ShoppingCart, Package, AlertTriangle } from "lucide-react";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { api, ApiError } from "@/lib/api";
import { currency, decimalAdd, decimalMul, formatDate } from "@/lib/formatters";
import { useCartStore } from "@/stores/cartStore";
import { toast } from "@/components/ui/Toast";

interface Product {
  id: string;
  nombre: string;
  codigo: string;
  stockActual: number;
  unidadBase: string;
  costoPromedioPonderado: string;
  categoria?: { nombre: string };
}

interface Props {
  product: Product | null;
  cartId: string | null;
  onClose: () => void;
}

export function ProductDispatchDialog(props: Props) {
  return <ProductDialog key={props.product?.id ?? "closed"} {...props} />;
}

function ProductDialog({ product, cartId, onClose }: Props) {
  const qc = useQueryClient();
  const [unit, setUnit] = useState<"unidad" | "caja">("unidad");
  const [cantidad, setCantidad] = useState(1);
  const [automatico, setAutomatico] = useState(true);
  const [picks, setPicks] = useState<Record<string, number>>({});
  const [lockError, setLockError] = useState<string | null>(null);
  const { setCartId, addItem, clearCart } = useCartStore();

  const { data: lotsData, isPending: lotsPending, error: lotsError } = useQuery({
    queryKey: ["products", product?.id, "lots"],
    queryFn: () => api.get<{ data: Array<{ id: string; unidadesPorCaja: number; cantidadActual: number; fechaVencimiento: string | null; costoUnitario: string }> }>(`/products/${product!.id}/lots?activeOnly=true`),
    enabled: !!product,
  });

  const lots = lotsData?.data ?? [];
  // Preview follows FEFO and each lot's own packaging. Reservations remain authoritative.
  const availableLots = lots.filter((l) => !l.fechaVencimiento || l.fechaVencimiento >= new Date().toISOString().slice(0, 10))
    .sort((a, b) => (a.fechaVencimiento ?? "9999").localeCompare(b.fechaVencimiento ?? "9999"));
  let remaining = cantidad;
  let resolvedUnits = 0;
  let totalCosto = "0";
  for (const lot of availableLots) {
    const packaging = automatico && unit === "caja" ? lot.unidadesPorCaja : 1;
    const count = automatico ? Math.min(remaining, Math.floor(lot.cantidadActual / packaging)) : (picks[lot.id] ?? 0);
    resolvedUnits += count * packaging;
    totalCosto = decimalAdd(totalCosto, decimalMul(lot.costoUnitario, count * packaging));
    remaining -= count;
  }

  const addMutation = useMutation({
    mutationFn: async () => {
      if (!product) throw new Error("Sin producto seleccionado");
      setLockError(null);

      const addToCart = (activeCartId: string) =>
        api.post<{ data: Parameters<typeof addItem>[0] }>(`/dispatch-carts/${activeCartId}/items`, {
          productId: product.id,
          cantidad: automatico ? cantidad : resolvedUnits,
          unit: automatico ? unit : "unidad",
          ...(!automatico ? { lotes: availableLots.filter((lot) => (picks[lot.id] ?? 0) > 0).map((lot) => ({ loteId: lot.id, cantidad: picks[lot.id] })) } : {}),
        });

      const createCart = async () => {
        const cart = await api.post<{ data: { cartId: string } }>("/dispatch-carts");
        setCartId(cart.data.cartId);
        return cart.data.cartId as string;
      };

      let activeCartId = cartId;
      if (!activeCartId) activeCartId = await createCart();

      let res;
      try {
        res = await addToCart(activeCartId);
      } catch (e) {
        if (e instanceof ApiError && e.problem.type === "not_found") {
          clearCart();
          activeCartId = await createCart();
          res = await addToCart(activeCartId);
        } else {
          throw e;
        }
      }
      return res.data;
    },
    onSuccess: (item) => {
      addItem(item);
      qc.invalidateQueries({ queryKey: ["dispatch-cart"] });
      toast.success(`${product?.nombre} agregado al carrito`);
      onClose();
    },
    onError: (e) => {
      if (e instanceof ApiError) {
        if (e.problem.type === "out_of_stock") {
          setLockError(e.problem.detail);
        } else if (e.problem.type === "validation_error") {
          setLockError(e.problem.detail);
        } else {
          if (["forbidden", "invalid_credentials"].includes(e.problem.type)) clearCart();
          toast.error(e.problem.detail);
        }
      } else {
        toast.error("Error al agregar al carrito");
      }
    },
  });

  if (!product) return null;

  const maxCantidad = availableLots.reduce((sum, lot) => sum + (automatico && unit === "caja"
    ? Math.floor(lot.cantidadActual / lot.unidadesPorCaja) : lot.cantidadActual), 0);
  const isUnavailable = maxCantidad < 1 || lotsPending || !!lotsError;

  return (
    <Modal open={!!product} onClose={onClose}>
      <ModalHeader>
        <div className="flex items-center gap-3 pr-8">
          <div className="p-2 bg-[hsl(var(--primary)/0.08)] rounded-xl">
            <Package size={18} className="text-[hsl(var(--primary))]" />
          </div>
          <div>
            <Dialog.Title className="text-base font-semibold text-gray-800">{product.nombre}</Dialog.Title>
            <Dialog.Description className="text-xs text-gray-400">{product.codigo} · {product.categoria?.nombre}</Dialog.Description>
          </div>
        </div>
      </ModalHeader>

      <ModalBody className="space-y-5">
        {/* Stock summary */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-gray-50 rounded-btn p-3 text-center">
            <p className="text-[11px] uppercase text-gray-400 font-semibold">Stock</p>
            <p className="text-xl font-bold text-gray-800 mt-0.5">{product.stockActual}</p>
            <p className="text-xs text-gray-400">unidades</p>
          </div>
          <div className="bg-gray-50 rounded-btn p-3 text-center">
            <p className="text-[11px] uppercase text-gray-400 font-semibold">Lotes activos</p>
            <p className="text-xl font-bold text-gray-800 mt-0.5">{lots.length}</p>
          </div>
          <div className="bg-gray-50 rounded-btn p-3 text-center">
            <p className="text-[11px] uppercase text-gray-400 font-semibold">Costo prom.</p>
            <p className="text-lg font-bold text-[hsl(var(--primary))] mt-0.5">
              {currency(product.costoPromedioPonderado ?? "0")}
            </p>
          </div>
        </div>

        {lotsError && <p role="alert" className="text-sm text-red-600">{lotsError instanceof ApiError ? lotsError.problem.detail : "No se pudieron cargar los lotes. Intenta de nuevo."}</p>}
        <label className="flex items-center gap-2 text-sm text-gray-700 pointer-coarse:min-h-11">
          <input type="checkbox" className="pointer-coarse:h-6 pointer-coarse:w-6" checked={automatico} onChange={(e) => setAutomatico(e.target.checked)} />
          FEFO automático
        </label>
        {/* Lots FEFO */}
        {lots.length > 0 && (
          <div>
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Lotes disponibles (FEFO)</p>
            <div className="divide-y divide-gray-50 border border-gray-100 rounded-btn">
              {availableLots.map((l) => (
                <div key={l.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                  <div>
                    <p className="text-xs font-medium text-gray-700">{l.cantidadActual} uds disponibles · {l.unidadesPorCaja} uds/caja</p>
                    <p className="text-[11px] text-gray-400">
                      {l.fechaVencimiento ? `Vence: ${formatDate(l.fechaVencimiento)}` : "Sin vencimiento"}
                    </p>
                  </div>
                  {!automatico && <input
                    aria-label={`Unidades del lote ${l.id}`} type="number" inputMode="numeric" min={0} max={l.cantidadActual} step={1}
                    value={picks[l.id] ?? 0}
                    onChange={(e) => setPicks({ ...picks, [l.id]: Math.min(l.cantidadActual, Math.max(0, Math.trunc(Number(e.target.value) || 0))) })}
                    className="w-20 border border-gray-200 rounded-btn px-2 py-1 text-base md:text-sm pointer-coarse:min-h-11"
                  />}
                  <span className="text-xs font-semibold text-[hsl(var(--primary))]">
                    {currency(l.costoUnitario)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {!automatico && <>
          <p className="text-sm text-gray-700">Total seleccionado: {resolvedUnits} unidades. Las reservas se confirman al agregar.</p>
          {availableLots.some((lot, index) => (picks[lot.id] ?? 0) < lot.cantidadActual && availableLots.slice(index + 1).some((later) => (picks[later.id] ?? 0) > 0 && (lot.fechaVencimiento ?? "9999") < (later.fechaVencimiento ?? "9999"))) &&
            <p role="alert" className="text-sm text-yellow-800">La selección omite unidades de un lote que vence antes.</p>}
        </>}
        {/* Unit toggle */}
        {automatico && <><div>
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Unidad de despacho</p>
          <div className="flex gap-1 p-1 bg-gray-100 rounded-btn w-fit">
            {(["unidad", "caja"] as const).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => { setUnit(u); setCantidad(1); }}
                className={`pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-4 py-1.5 text-xs font-medium rounded-[calc(var(--radius-btn)-2px)] transition-colors capitalize ${
                  unit === u ? "bg-white text-gray-800 shadow-sm" : "text-gray-500 hover:text-gray-700"
                }`}
              >
                {u === "caja" ? "Caja (según lote)" : "Unidad"}
              </button>
            ))}
          </div>
        </div>

        {/* Quantity */}
        <div>
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Cantidad</p>
          <div className="flex items-center gap-3">
            <button
              onClick={() => setCantidad((c) => Math.max(1, c - 1))}
              className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 w-9 h-9 rounded-btn border border-gray-200 flex items-center justify-center text-gray-600 hover:bg-gray-50 text-lg font-medium"
            >
              −
            </button>
            <input
              type="number" inputMode="numeric"
              min={1}
              max={maxCantidad}
              value={cantidad}
              onChange={(e) => setCantidad(Math.min(maxCantidad, Math.max(1, parseInt(e.target.value) || 1)))}
              aria-label="Cantidad" className="pointer-coarse:min-h-11 w-20 h-9 text-center border border-gray-200 rounded-btn text-base md:text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary))]"
            />
            <button
              onClick={() => setCantidad((c) => Math.min(maxCantidad, c + 1))}
              className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 w-9 h-9 rounded-btn border border-gray-200 flex items-center justify-center text-gray-600 hover:bg-gray-50 text-lg font-medium"
            >
              +
            </button>
            <span className="text-xs text-gray-400">
              máx. {maxCantidad} {unit === "caja" ? "cajas" : "unidades"}
            </span>
          </div>
        </div>

        </>}
        {/* Cost preview */}
        <div className="bg-[hsl(var(--primary)/0.04)] border border-[hsl(var(--primary)/0.12)] rounded-btn p-4 grid grid-cols-1 sm:grid-cols-2 items-center gap-4">
          <div>
            <p className="text-xs text-gray-500">
              {automatico ? cantidad : resolvedUnits} {automatico ? unit : "unidad"}{(automatico ? cantidad : resolvedUnits) > 1 ? "s" : ""}
              {automatico && unit === "caja" ? ` ≈ ${resolvedUnits} unidades (según lotes)` : ""}
            </p>
            <p className="text-xs text-gray-400">{automatico ? "Estimación FEFO; se confirma al reservar" : "Selección manual en unidades; se confirma al reservar"}</p>
          </div>
          <div className="sm:text-right">
            <p className="text-[11px] uppercase text-gray-400 font-semibold">Costo estimado</p>
            <p className="text-2xl font-bold text-[hsl(var(--primary))]">{currency(totalCosto)}</p>
          </div>
        </div>

        {/* Lock conflict warning */}
        {lockError && (
          <div className="flex items-start gap-2 bg-yellow-50 border border-yellow-200 text-yellow-800 text-sm rounded-btn px-3 py-2">
            <AlertTriangle size={15} className="shrink-0 mt-0.5" />
            <span>{lockError}</span>
          </div>
        )}
      </ModalBody>

      <ModalFooter>
        <Button variant="ghost" onClick={onClose}>Cancelar</Button>
        <Button
          variant="primary"
          onClick={() => addMutation.mutate()}
          loading={addMutation.isPending}
          disabled={(automatico ? cantidad < 1 : resolvedUnits < 1) || isUnavailable}
        >
          <ShoppingCart size={15} />
          Agregar al carrito
        </Button>
      </ModalFooter>
    </Modal>
  );
}
