import { cn } from "@/lib/utils";
import { useBump } from "@/lib/useBump";
import { Button } from "@/components/ui/Button";
import { useState, useEffect, useRef } from "react";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Check, Package, Plus, Search, ShoppingCart } from "lucide-react";

import { ProductDispatchDialog, type Product } from "@/components/dispatch/ProductDispatchDialog";
import { CartDrawer } from "@/components/dispatch/CartDrawer";
import { DataTable, type DataTableColumn, type DataTableSort } from "@/components/ui/DataTable";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { stockStatusChip } from "@/components/ui/StatusChip";
import { api, ApiError } from "@/lib/api";
import { compareDecimal, currency } from "@/lib/formatters";
import { useCartStore } from "@/stores/cartStore";
import { useAuthStore } from "@/stores/authStore";
import { toast } from "@/components/ui/Toast";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

type DispatchProduct = Product & { stockMinimo: number };
type ProductPage = { data: DispatchProduct[]; meta: { pages: number; total: number } };
const VIEW_KEY = "stocklisto-dispatch-view";

/** Same mark in both views: a grey plus that takes colour on hover, and a check once in the cart. */
function CartMark({ added, className }: { added: boolean; className?: string }) {
  const Icon = added ? Check : Plus;
  return <span aria-hidden="true" data-added={added} className={cn(
    "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors",
    added ? "border-[hsl(var(--primary))] bg-[hsl(var(--primary))] text-white"
      : "border-gray-300 bg-white text-gray-500 group-hover:border-[hsl(var(--primary))] group-hover:bg-[hsl(var(--primary))] group-hover:text-white group-focus-visible:border-[hsl(var(--primary))] group-focus-visible:bg-[hsl(var(--primary))] group-focus-visible:text-white pointer-coarse:border-[hsl(var(--primary))] pointer-coarse:text-[hsl(var(--primary))] group-disabled:border-gray-200 group-disabled:bg-gray-50 group-disabled:text-gray-300",
    className)}><Icon size={13} /></span>;
}

/** A product never bought with a cost has none; "Q 0.00" would read as a real price. */
function averageCost({ costoPromedioPonderado: cost }: DispatchProduct) {
  return !cost || compareDecimal(cost, "0") === 0 ? <span className="text-gray-600">Sin costo</span>
    : <span className="font-semibold text-[hsl(var(--primary))]">{currency(cost)}</span>;
}

export default function Despacho() {
  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q.trim(), 300);
  const [selectedCategory, setSelectedCategory] = useState("");
  const [showWithoutStock, setShowWithoutStock] = useState(false);
  const [sort, setSort] = useState<DataTableSort | null>(null);
  const [view, setView] = useState(() => {
    try { return localStorage.getItem(VIEW_KEY) === "cards" ? "cards" : "table"; }
    catch { return "table"; }
  });
  const changeView = (value: string) => {
    setView(value);
    try { localStorage.setItem(VIEW_KEY, value); } catch { /* The view still works without storage. */ }
  };
  const [selectedProduct, setSelectedProduct] = useState<DispatchProduct | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const creatingCartRef = useRef(false);

  const { cartId, setCartId, setItems, clearCart, items } = useCartStore();
  const { user } = useAuthStore();
  const badgeRef = useBump(items.length);
  /** Units of each product already in the cart, over all its lines. */
  const inCart = new Map<string, number>();
  for (const item of items) inCart.set(item.productoId, (inCart.get(item.productoId) ?? 0) + item.cantidad);

  useEffect(() => {
    let cancelled = false;

    async function createCart() {
      if (creatingCartRef.current) return;
      creatingCartRef.current = true;
      try {
        const res = await api.post<{ data: { cartId: string } }>("/dispatch-carts");
        if (!cancelled) {
          setCartId(res.data.cartId);
          setItems([]);
        }
      } catch (e) {
        if (!cancelled) toast.error(e instanceof ApiError ? e.problem.detail : "No se pudo crear el carrito.");
      } finally {
        creatingCartRef.current = false;
      }
    }

    async function ensureCart() {
      if (!user) return;
      if (!cartId) {
        await createCart();
        return;
      }

      try {
        const res = await api.get<{ data: { items: Parameters<typeof setItems>[0] } }>(`/dispatch-carts/${cartId}`);
        if (!cancelled) setItems(res.data.items ?? []);
      } catch (e) {
        if (e instanceof ApiError && e.problem.type === "not_found") {
          if (!cancelled) {
            clearCart();
            toast.info("El carrito expiró; vuelve a agregar los productos.");
          }
          await createCart();
        } else if (!cancelled && e instanceof ApiError) {
          toast.error(e.problem.detail);
          if (["forbidden", "invalid_credentials"].includes(e.problem.type)) clearCart();
        } else if (!cancelled) {
          toast.error("No se pudo recuperar el carrito.");
        }
      }
    }

    ensureCart();
    return () => {
      cancelled = true;
    };
  }, [user?.id, cartId, setCartId, setItems, clearCart]);

  const { data: productsData, isLoading, isPlaceholderData, error, refetch, hasNextPage, fetchNextPage, isFetchingNextPage, isFetchNextPageError } = useInfiniteQuery({
    queryKey: ["products", "dispatch", debouncedQ, selectedCategory, showWithoutStock, sort],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({
        status: showWithoutStock ? "active" : "available",
        search: debouncedQ,
        page: String(pageParam),
        perPage: "50",
      });
      if (selectedCategory) params.set("category", selectedCategory);
      if (sort) { params.set("sort", sort.id); params.set("order", sort.descending ? "desc" : "asc"); }
      return api.get<ProductPage>(`/products?${params.toString()}`);
    },
    getNextPageParam: (lastPage, pages) => pages.length < lastPage.meta.pages ? pages.length + 1 : undefined,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });

  const { data: categoriesData } = useQuery({
    queryKey: ["categories"],
    queryFn: () => api.get<{ data: { id: string; nombre: string }[] }>("/categories"),
  });

  const products = productsData?.pages.flatMap(page => page.data) ?? [];
  const categories = categoriesData?.data ?? [];

  // Only what limits a dispatch: a normal level needs no chip here.
  const stockBadge = (stockActual: number, stockMinimo: number) => stockActual === 0 || stockActual <= stockMinimo ? stockStatusChip(stockActual, stockMinimo) : null;

  const columns: DataTableColumn<DispatchProduct>[] = [
    { id: "codigo", header: "Código", cell: product => product.codigo, priority: "secondary", sortable: true },
    { id: "nombre", header: "Producto", cell: product => <span className="font-medium break-words">{product.nombre}</span>, priority: "primary", sortable: true },
    { id: "categoria", header: "Categoría", cell: product => product.categoria?.nombre ?? "Sin categoría" },
    { id: "stock", header: "Stock", cell: product => <div className="flex flex-wrap items-center gap-2"><span>{product.stockActual} uds.</span>{stockBadge(product.stockActual, product.stockMinimo)}</div>, priority: "secondary", sortable: true },
    { id: "costo", header: "Costo prom.", cell: averageCost, sortable: true },
    { id: "agregar", header: "Acción", cell: product => {
      const units = inCart.get(product.id);
      return <button type="button" disabled={product.stockActual <= 0} onClick={() => setSelectedProduct(product)}
        title={units ? "Ya está en el carrito. Agregar más" : "Agregar al carrito"}
        aria-label={units ? `Agregar más ${product.nombre}, ${units} uds. en el carrito` : `Agregar ${product.nombre}`}
        className="group inline-flex items-center gap-2 whitespace-nowrap rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--primary))] focus-visible:ring-offset-2 disabled:cursor-not-allowed pointer-coarse:min-h-11 pointer-coarse:min-w-11">
        <CartMark added={!!units} />{units && <span className="pr-2 text-xs font-medium text-[hsl(var(--primary))]">{units} uds.</span>}
      </button>;
    }, priority: "secondary" },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-800">Despacho</h1>
          <p className="text-sm text-gray-400 mt-0.5">Selecciona los productos a despachar</p>
        </div>
        <button
          onClick={() => setCartOpen(true)}
          className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 relative flex items-center gap-2 bg-[hsl(var(--primary))] text-white text-sm font-medium px-4 py-2 rounded-btn hover:bg-[hsl(var(--primary)/0.9)] transition-colors"
        >
          <ShoppingCart size={16} />
          Carrito
          {items.length > 0 && (
            <span ref={badgeRef} className="absolute -top-1.5 -right-1.5 w-5 h-5 flex items-center justify-center text-[10px] font-bold bg-[hsl(var(--accent))] text-[hsl(var(--accent-foreground))] rounded-full">
              {items.length}
            </span>
          )}
        </button>
      </div>

      {/* Filters */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full min-w-0 sm:flex-1 sm:max-w-xs">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            aria-label="Buscar producto"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar producto..."
            className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 text-base md:text-sm w-full h-9 pl-8 pr-3 border border-gray-200 rounded-btn focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary))] bg-white"
          />
        </div>
        <select
          aria-label="Filtrar por categoría"
          value={selectedCategory}
          onChange={(e) => setSelectedCategory(e.target.value)}
          className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 max-w-full min-w-0 text-base md:text-sm h-9 px-3 border border-gray-200 rounded-btn focus:outline-none focus:ring-2 focus:ring-[hsl(var(--primary))] bg-white"
        >
          <option value="">Todas las categorías</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.nombre}</option>
          ))}
        </select>
        <div className="ml-auto max-w-full"><SegmentedControl aria-label="Vista de productos" value={view} onChange={changeView} options={[{ value: "table", label: "Tabla" }, { value: "cards", label: "Tarjetas" }]} /></div>
        </div>
        <label className="flex w-fit items-center gap-2 text-sm text-gray-700 pointer-coarse:min-h-11">
          <input type="checkbox" className="h-4 w-4 pointer-coarse:h-6 pointer-coarse:w-6" checked={showWithoutStock} onChange={event => setShowWithoutStock(event.target.checked)} />Mostrar sin stock
        </label>
      </div>

      {error && (view === "cards" || products.length > 0) && <div role="alert" className="text-sm text-red-700">{error instanceof ApiError ? error.problem.detail : "No se pudieron cargar los productos."}<Button variant="outline" onClick={() => void (isFetchNextPageError ? fetchNextPage() : refetch())}>Reintentar</Button></div>}
      {/* Product grid */}
      <div key={view} className="animate-in fade-in-0 duration-200 motion-reduce:animate-none">
      {view === "table" ? <DataTable sort={sort} onSortChange={setSort} refreshing={isPlaceholderData} columns={columns} rows={products} rowKey={product => product.id} rowClassName={product => inCart.has(product.id) ? "bg-[hsl(var(--primary)/0.06)] hover:bg-[hsl(var(--primary)/0.1)]" : undefined} loading={isLoading} error={products.length === 0 ? error : undefined} onRetry={() => void refetch()}
        empty={<div className="p-8 text-center text-sm text-gray-600">{showWithoutStock ? "Sin productos activos" : "Sin productos disponibles"}</div>}
        hasMore={hasNextPage} onLoadMore={() => void fetchNextPage()} loadingMore={isFetchingNextPage} total={productsData?.pages[0].meta.total} /> : isLoading ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="bg-white rounded-card p-4 h-40 animate-pulse motion-reduce:animate-none border border-gray-100" />
          ))}
        </div>
      ) : error && products.length === 0 ? null : products.length === 0 ? (
        <div className="bg-white rounded-card p-12 text-center border border-gray-100">
          <Package size={32} className="mx-auto text-gray-200 mb-2" />
          <p className="text-gray-400 text-sm">{showWithoutStock ? "Sin productos activos" : "Sin productos disponibles"}</p>
        </div>
      ) : (
        <div aria-busy={isPlaceholderData} className={`grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4 transition-opacity ${isPlaceholderData ? "opacity-60" : ""}`}>
          {products.map((p) => {
            const units = inCart.get(p.id);
            const outOfStock = p.stockActual <= 0;
            const badge = stockBadge(p.stockActual, p.stockMinimo);
            return (
              <button
                key={p.id}
                onClick={() => !outOfStock && setSelectedProduct(p)}
                disabled={outOfStock}
                aria-disabled={outOfStock}
                className={`pointer-coarse:min-h-11 pointer-coarse:min-w-11 flex flex-col items-stretch justify-start min-w-0 bg-white rounded-card p-4 shadow-sm border text-left transition-[border-color,box-shadow,translate] relative group ${
                  units ? "border-[hsl(var(--primary))] ring-1 ring-[hsl(var(--primary))]" : "border-gray-100"
                } ${outOfStock ? "opacity-50 cursor-not-allowed" : "hover:shadow-md hover:-translate-y-0.5"}`}
              >
                <span className="flex min-h-6 items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-xs font-medium text-gray-600">{p.codigo}</span>
                  <CartMark added={!!units} />
                </span>
                <span title={p.nombre} className="mt-2 line-clamp-6 break-words md:line-clamp-4 text-sm font-semibold leading-snug text-gray-800">{p.nombre}</span>
                <span className="mb-3 mt-1 truncate text-xs text-gray-600">{p.categoria?.nombre ?? "Sin categoría"}</span>
                <span className="mt-auto flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-xs">
                  <span className="font-medium text-gray-700">{p.stockActual} uds.</span>
                  {averageCost(p)}
                </span>
                {badge && <span className="mt-2">{badge}</span>}
                {units && <p className="mt-1 text-xs font-medium text-[hsl(var(--primary))]">{units} uds. en el carrito</p>}
              </button>
            );
          })}
        </div>
      )}

      </div>
      {view === "cards" && productsData && <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-gray-600"><span role="status">{products.length} de {productsData.pages[0].meta.total}</span>{hasNextPage && <Button variant="outline" loading={isFetchingNextPage} onClick={() => void fetchNextPage()}>Cargar más</Button>}</div>}
      {/* Dialogs */}
      <ProductDispatchDialog
        product={selectedProduct}
        cartId={cartId}
        onClose={() => setSelectedProduct(null)}
      />
      <CartDrawer open={cartOpen} onClose={() => setCartOpen(false)} />
    </div>
  );
}
