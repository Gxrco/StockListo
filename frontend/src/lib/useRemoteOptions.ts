import { api } from "@/lib/api";

export interface NamedOption { id: string; nombre: string }
export interface ProductOption extends NamedOption { codigo: string }
export const optionKey = (item: NamedOption) => item.id;
export const optionLabel = (item: NamedOption) => item.nombre;
export const productLabel = (item: ProductOption) => `${item.nombre} (${item.codigo})`;

export async function fetchProductOptions(search: string, page: number) {
  const params = new URLSearchParams({ search, page: String(page), perPage: "25" });
  const result = await api.get<{ data: ProductOption[]; meta: { total: number } }>(`/products?${params}`);
  return { items: result.data, total: result.meta.total };
}
export async function fetchUserOptions(search: string, page: number) {
  const params = new URLSearchParams({ search, page: String(page), limit: "25" });
  const result = await api.get<{ data: NamedOption[]; meta: { total: number } }>(`/users?${params}`);
  return { items: result.data, total: result.meta.total };
}
