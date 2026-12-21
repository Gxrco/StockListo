import { useBump } from "@/lib/useBump";
import { Button } from "@/components/ui/Button";
import { useState, useEffect, useRef } from "react";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ShoppingCart, Search, Package } from "lucide-react";

import { ProductDispatchDialog, type Product } from "@/components/dispatch/ProductDispatchDialog";
import { CartDrawer } from "@/components/dispatch/CartDrawer";
import { DataTable, type DataTableColumn, type DataTableSort } from "@/components/ui/DataTable";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { StatusChip } from "@/components/ui/StatusChip";
import { api, ApiError } from "@/lib/api";
import { currency } from "@/lib/formatters";
import { useCartStore } from "@/stores/cartStore";
import { useAuthStore } from "@/stores/authStore";
import { toast } from "@/components/ui/Toast";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

type DispatchProduct = Product & { stockMinimo: number };
type ProductPage = { data: DispatchProduct[]; meta: { pages: number; total: number } };
const VIEW_KEY = "stocklisto-dispatch-view";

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

  const stockBadge = (stockActual: number, stockMinimo: number) => {
    if (stockActual === 0) return <StatusChip variant="critical" label="Sin stock" />;
    if (stockActual <= stockMinimo) return <StatusChip variant="warning" label="Bajo stock" />;
    return null;
  };

  const columns: DataTableColumn<DispatchProduct>[] = [
    { id: "codigo", header: "Código", cell: product => product.codigo, priority: "secondary", sortable: true },
    { id: "nombre", header: "Producto", cell: product => <span className="font-medium break-words">{product.nombre}</span>, priority: "primary", sortable: true },
    { id: "categoria", header: "Categoría", cell: product => product.categoria?.nombre ?? "Sin categoría" },
    { id: "stock", header: "Stock", cell: product => <div className="flex flex-wrap items-center gap-2"><span>{product.stockActual} uds.</span>{stockBadge(product.stockActual, product.stockMinimo)}</div>, priority: "secondary", sortable: true },
    { id: "costo", header: "Costo prom.", cell: product => currency(product.costoPromedioPonderado ?? "0"), sortable: true },
    { id: "agregar", header: "Acción", cell: product => <Button size="sm" aria-label={`Agregar ${product.nombre}`} disabled={product.stockActual <= 0} onClick={() => setSelectedProduct(product)}>Agregar</Button>, priority: "secondary" },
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
      {view === "table" ? <DataTable sort={sort} onSortChange={setSort} refreshing={isPlaceholderData} columns={columns} rows={products} rowKey={product => product.id} loading={isLoading} error={products.length === 0 ? error : undefined} onRetry={() => void refetch()}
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
            const inCart = items.some((i) => i.productoId === p.id);
            const outOfStock = p.stockActual <= 0;
            return (
              <button
                key={p.id}
                onClick={() => !outOfStock && setSelectedProduct(p)}
                disabled={outOfStock}
                aria-disabled={outOfStock}
                className={`pointer-coarse:min-h-11 pointer-coarse:min-w-11 min-w-0 bg-white rounded-card p-4 shadow-sm border text-left transition-[border-color,box-shadow,translate] relative ${
                  inCart ? "border-[hsl(var(--primary)/0.4)] ring-1 ring-[hsl(var(--primary)/0.2)]" : "border-gray-100"
                } ${outOfStock ? "opacity-50 cursor-not-allowed" : "hover:shadow-md hover:-translate-y-0.5"}`}
              >
                {inCart && (
                  <span className="absolute top-2 right-2 w-4 h-4 bg-[hsl(var(--primary))] rounded-full flex items-center justify-center">
                    <ShoppingCart size={9} className="text-white" />
                  </span>
                )}
                <div className="h-16 bg-gray-100 rounded-lg mb-3 flex items-center justify-center">
                  <span className="text-2xl">📦</span>
                </div>
                <p className="text-sm font-semibold text-gray-800 truncate">{p.nombre}</p>
                <p className="text-xs text-gray-400 mt-0.5 truncate">
                  {p.categoria?.nombre ?? "Sin categoría"}
                </p>
                <div className="flex flex-wrap items-center justify-between mt-2 gap-1">
                  <span className="text-xs text-gray-600 font-medium">{p.stockActual} uds.</span>
                  {stockBadge(p.stockActual, p.stockMinimo)}
                </div>
                <p className="text-xs font-semibold text-[hsl(var(--primary))] mt-1">
                  {currency(p.costoPromedioPonderado ?? "0")}
                </p>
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
