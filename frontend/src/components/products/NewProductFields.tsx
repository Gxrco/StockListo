import { useEffect, useRef, useState } from "react";
import { Controller, useForm, useWatch, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus } from "lucide-react";
import { z } from "zod";
import { api, ApiError } from "@/lib/api";
import { unidadOptions } from "@/lib/units";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { Button } from "@/components/ui/Button";
import { FieldGroup } from "@/components/ui/FieldGroup";
import { Input } from "@/components/ui/Input";
import { NumberField } from "@/components/ui/NumberField";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";

export const productSchema = z.object({
  codigo: z.string().trim().min(1, "Requerido").max(60),
  nombre: z.string().trim().min(1, "Requerido").max(200),
  idCategoria: z.string().min(1, "Selecciona una categoría"),
  unidadBase: z.string().min(1),
  stockMinimo: z.number({ invalid_type_error: "Escribe un número; 0 si no quieres alertas" }).int().min(0),
  descripcion: z.string().optional(),
});
export type ProductForm = z.infer<typeof productSchema>;
export interface CreatedProduct { id: string; codigo: string; nombre: string }

interface CodeOwner { id: string; codigo: string; nombre: string; activo: boolean }
interface NextCode { prefijo: string | null; siguiente: string | null; ultimos: { codigo: string; nombre: string }[] }

const defaults = { codigo: "", nombre: "", idCategoria: "", unidadBase: "unidad", stockMinimo: 0, descripcion: "" };

/** Form and mutation shared by Inventario and the ingress dialog. */
export function useNewProduct(onCreated: (product: CreatedProduct & { unidadBase: string }) => void, onError: (message: string) => void) {
  const qc = useQueryClient();
  const form = useForm<ProductForm>({ resolver: zodResolver(productSchema), defaultValues: defaults });
  const mutation = useMutation({
    mutationFn: (body: ProductForm) => api.post<{ data: CreatedProduct }>("/products", { ...body, descripcion: body.descripcion?.trim() || undefined }),
    onSuccess: (res, body) => {
      void qc.invalidateQueries({ queryKey: ["products"] });
      onCreated({ ...res.data, unidadBase: body.unidadBase });
    },
    onError: e => {
      // Someone may have taken the code meanwhile: ask again, keeping everything typed.
      const taken = e instanceof ApiError && e.problem.type === "conflict";
      if (taken) for (const key of ["next-code", "check-code"]) void qc.invalidateQueries({ queryKey: ["products", key] });
      onError(e instanceof ApiError ? `${e.problem.detail}${taken ? " Revisa el código y vuelve a guardar." : ""}` : "No se pudo crear el producto");
    },
  });
  return { form, submit: form.handleSubmit(body => mutation.mutate(body)), reset: () => form.reset(defaults), pending: mutation.isPending };
}

/** The category proposes the code that follows; the code is checked and the name compared as they are typed. */
export function NewProductFields({ form, guided }: { form: UseFormReturn<ProductForm>; guided: boolean }) {
  const { register, control, setValue, getValues, formState: { errors } } = form;
  const [idCategoria, codigo, nombre] = useWatch({ control, name: ["idCategoria", "codigo", "nombre"] });
  const [notes, setNotes] = useState(false);
  const categories = useQuery({ queryKey: ["categories"], queryFn: () => api.get<{ data: { id: string; nombre: string }[] }>("/categories") });

  const next = useQuery({
    queryKey: ["products", "next-code", idCategoria], enabled: !!idCategoria, staleTime: 0,
    queryFn: () => api.get<{ data: NextCode }>(`/products/next-code?categoryId=${idCategoria}`),
  });
  const series = next.data?.data;
  const suggested = series?.siguiente ?? "";
  // Follow the suggestion only while the code is empty or still the one proposed before.
  const proposed = useRef("");
  useEffect(() => {
    const current = getValues("codigo");
    if (current && current !== proposed.current) return;
    proposed.current = suggested;
    if (current !== suggested) setValue("codigo", suggested, { shouldValidate: !!suggested });
  }, [suggested, idCategoria, getValues, setValue]);

  const typedCode = codigo.trim(), settledCode = useDebouncedValue(typedCode);
  const check = useQuery({
    queryKey: ["products", "check-code", settledCode], enabled: !!settledCode, staleTime: 0,
    queryFn: () => api.get<{ data: { producto: CodeOwner | null } }>(`/products/check-code?codigo=${encodeURIComponent(settledCode)}`),
  });
  const checked = settledCode === typedCode && typedCode ? check.data?.data : undefined;
  const owner = checked?.producto;

  const typedName = nombre.trim(), settledName = useDebouncedValue(typedName);
  const similar = useQuery({
    queryKey: ["products", "similar", settledName], enabled: settledName.length >= 4,
    queryFn: () => api.get<{ data: CodeOwner[] }>(`/products/similar?nombre=${encodeURIComponent(settledName)}`),
  });
  const alike = typedName.length >= 4 ? similar.data?.data ?? [] : [];

  const last = series?.ultimos?.[0];
  const reference = !idCategoria ? "Elige la categoría y se propone el que sigue."
    : next.isError ? "No se pudo consultar el código que sigue. Escríbelo a mano."
    : !series ? "Buscando el código que sigue…"
    : !series.prefijo ? "Esta categoría no tiene prefijo. Escribe el código completo; un administrador puede definir el prefijo en Configuración."
    : last ? `Último: ${last.codigo} · ${last.nombre}` : "Será el primer código de esta categoría.";

  return <div className={guided ? "divide-y divide-gray-200" : "grid items-start gap-5 sm:grid-cols-2"}>
    <FieldGroup guided={guided} title="¿De qué categoría es?" hint="La categoría define con qué letras empieza el código. El número es el que sigue del último registrado; puedes cambiarlo.">
      <div className={guided ? "grid items-start gap-x-8 gap-y-5 sm:grid-cols-2" : "contents"}>
        <div>
          <Select required label="Categoría" error={errors.idCategoria?.message} {...register("idCategoria")} placeholder="Selecciona una categoría"
            options={(categories.data?.data ?? []).map(c => ({ value: c.id, label: c.nombre }))} />
          {categories.isError && <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void categories.refetch()}>Reintentar categorías</Button>}
        </div>
        <div className="space-y-1">
          <Input required label="Código" maxLength={60} autoComplete="off" {...register("codigo")}
            error={owner ? `Ya lo usa ${owner.nombre} (${owner.codigo}${owner.activo ? "" : ", inactivo"}).` : errors.codigo?.message} />
          <div role="status" className="space-y-1 text-xs text-gray-600">
            {checked && !owner && <p className="flex items-center gap-1 font-medium text-green-700"><Check size={13} aria-hidden="true" />Disponible</p>}
            {!(owner && owner.codigo === last?.codigo) && <p className="break-words">{reference}</p>}
          </div>
          {suggested && typedCode !== suggested && <button type="button" onClick={() => { proposed.current = suggested; setValue("codigo", suggested, { shouldValidate: true }); }}
            className="rounded text-xs font-medium text-[hsl(var(--primary))] hover:underline pointer-coarse:min-h-11">Usar {suggested}</button>}
        </div>
      </div>
      {guided && !!series?.ultimos?.length && <div className="text-sm">
        <p className="text-xs font-medium text-gray-700">Últimos códigos con {series.prefijo}</p>
        <ul className="mt-1 divide-y divide-gray-100">{series.ultimos.map(item => <li key={item.codigo} className="flex gap-4 py-1.5"><span className="shrink-0 font-medium text-gray-800">{item.codigo}</span><span className="min-w-0 break-words text-gray-600">{item.nombre}</span></li>)}</ul>
      </div>}
    </FieldGroup>
    <FieldGroup guided={guided} title="¿Cómo se llama?" hint="Incluye la marca, el tamaño o la presentación para distinguirlo. Si ya hay uno parecido, aparece debajo.">
      <div className="space-y-2 sm:col-span-full">
        <Input required label="Nombre del producto" maxLength={200} autoComplete="off" error={errors.nombre?.message} {...register("nombre")} placeholder="ej. Agua pura 500 ml" />
        <div role="status">{alike.length > 0 && <div className="rounded-btn bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <p className="font-medium">¿Es alguno de estos? Ya están registrados.</p>
          <ul className="mt-1 space-y-0.5">{alike.map(item => <li key={item.id} className="break-words">{item.codigo} · {item.nombre}{!item.activo && " (inactivo)"}</li>)}</ul>
        </div>}</div>
      </div>
    </FieldGroup>
    <FieldGroup guided={guided} title="¿Cómo se controla?" hint="La unidad base es la medida en la que se cuenta el stock. El stock mínimo es la cantidad desde la que quieres que la app te avise.">
      <div className={guided ? "grid items-start gap-x-8 gap-y-5 sm:grid-cols-2" : "contents"}>
        <Select required label="Unidad base" error={errors.unidadBase?.message} {...register("unidadBase")} options={unidadOptions} />
        <Controller name="stockMinimo" control={control} render={({ field }) => <NumberField required label="Stock mínimo (alerta)" hint="Con 0 no se generan alertas de stock." min={0}
          error={errors.stockMinimo?.message} name={field.name} ref={field.ref} onBlur={field.onBlur} value={field.value} onValueChange={field.onChange} />} />
      </div>
      <div className="sm:col-span-full">
        {notes ? <Textarea autoFocus label="Descripción" {...register("descripcion")} rows={2} placeholder="Notas adicionales..." />
          : <Button type="button" variant="outline" onClick={() => setNotes(true)}><Plus size={16} aria-hidden="true" />Agregar descripción</Button>}
      </div>
    </FieldGroup>
  </div>;
}
