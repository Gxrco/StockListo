import { useEffect, useId, useRef, useState, type Key, type ReactNode } from "react";
import { ChevronDown, X } from "lucide-react";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { cn } from "@/lib/utils";

export interface SearchSelectProps<T> {
  fetchPage: (search: string, page: number) => Promise<{ items: T[]; total: number }>;
  getKey: (item: T) => Key;
  getLabel: (item: T) => string;
  value: T | null;
  onChange: (value: T | null) => void;
  renderOption?: (item: T) => ReactNode;
  emptyContent?: ReactNode;
  required?: boolean;
  label?: string;
  id?: string;
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  debounceMs?: number;
  /** false: focus alone leaves the list closed; a click, typing or an arrow key opens it. */
  openOnFocus?: boolean;
  className?: string;
}

/** Pages start at 1. The popup keeps DOM focus on the input while navigating options. */
export function SearchSelect<T>({ fetchPage, getKey, getLabel, value, onChange, renderOption, emptyContent, required,
  label = "Buscar opción", id, placeholder = "Buscar…", clearable = true, disabled = false,
  debounceMs = 300, openOnFocus = true, className }: SearchSelectProps<T>) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const listId = `${inputId}-list`;
  const hintId = `${inputId}-hint`;
  const input = useRef<HTMLInputElement>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const pointerInside = useRef(false);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const debounced = useDebouncedValue(search, debounceMs);
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [active, setActive] = useState(-1);
  const waiting = loading || search !== debounced;

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) { pointerInside.current = false; setOpen(false); }
    };
    const release = () => { pointerInside.current = false; };
    const cancel = () => {
      release();
      if (!wrapper.current?.contains(document.activeElement)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("pointerup", release);
    document.addEventListener("pointercancel", cancel);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("pointerup", release);
      document.removeEventListener("pointercancel", cancel);
    };
  }, []);

  useEffect(() => {
    input.current?.setCustomValidity(required && value === null ? "Selecciona una opción." : "");
  }, [required, value]);

  useEffect(() => {
    if (!open || search !== debounced) return;
    let cancelled = false;
    setLoading(true);
    setError(false);
    if (page === 1) { setItems([]); setTotal(0); setActive(-1); }
    void (async () => {
      try {
        const result = await fetchPage(debounced, page);
        if (cancelled) return;
        setItems(previous => {
          const combined = page === 1 ? result.items : [...previous, ...result.items];
          return [...new Map(combined.map(item => [getKey(item), item])).values()];
        });
        setTotal(result.total);
      } catch {
        if (!cancelled) setError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [open, search, debounced, page, retry, fetchPage, getKey]);

  useEffect(() => {
    if (open && active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: "nearest" });
  }, [active, listId, open]);

  function begin() {
    if (disabled || open) return;
    setSearch(""); setItems([]); setTotal(0); setPage(1); setActive(-1); setError(false); setLoading(true); setOpen(true);
  }
  function select(item: T) {
    onChange(item);
    input.current?.focus();
    setOpen(false);
  }
  const hasOptions = !waiting || page > 1;
  return <div ref={wrapper} className={cn("relative min-w-0 space-y-1", className)} onPointerDownCapture={() => { pointerInside.current = true; }} onBlur={event => {
    if (!pointerInside.current && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <label htmlFor={inputId} className="block text-xs font-medium text-gray-700">{label}{required && <span aria-hidden="true" className="text-[hsl(var(--error))]"> *</span>}</label>
    <div className="relative">
      <input ref={input} id={inputId} role="combobox" aria-autocomplete="list" aria-expanded={open}
        aria-controls={open ? listId : undefined} aria-activedescendant={open && active >= 0 && hasOptions && items[active] ? `${listId}-${active}` : undefined}
        aria-describedby={open ? hintId : undefined} aria-required={required} required={required && value === null} disabled={disabled} autoComplete="off"
        placeholder={placeholder} value={open ? search : value === null ? "" : getLabel(value)}
        onFocus={openOnFocus ? begin : undefined} onClick={begin} onChange={event => {
          if (!open) { setTotal(0); setLoading(true); setOpen(true); }
          // While closed the field shows the chosen label: search only for what was added after it.
          const typed = event.target.value, chosen = !open && value !== null ? getLabel(value) : "";
          setSearch(chosen && typed.startsWith(chosen) ? typed.slice(chosen.length) : typed); setPage(1); setItems([]); setActive(-1); setError(false); }}
        onKeyDown={event => {
          if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); return; }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) { begin(); return; }
            if (hasOptions && items.length) setActive(index => event.key === "ArrowDown" ? (index + 1) % items.length : index <= 0 ? items.length - 1 : index - 1);
          } else if (open && hasOptions && items.length && (event.key === "Home" || event.key === "End")) {
            event.preventDefault(); setActive(event.key === "Home" ? 0 : items.length - 1);
          } else if (event.key === "Enter" && open) {
            event.preventDefault();
            if (hasOptions && items[active]) select(items[active]);
          }
        }}
        className="w-full h-10 pl-3 pr-16 pointer-coarse:pr-20 border border-gray-500 rounded-btn bg-white text-base md:text-sm pointer-coarse:min-h-11 disabled:opacity-50" />
      <ChevronDown aria-hidden="true" size={14} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-gray-600" />
      {clearable && value !== null && !disabled && <button type="button" aria-label={`Limpiar ${label}`} className="absolute right-6 top-1/2 -translate-y-1/2 grid h-8 w-8 place-items-center rounded-btn pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => { onChange(null); setSearch(""); setPage(1); setActive(-1); input.current?.focus(); }}><X size={16} /></button>}
    </div>
    {open && <div className="animate-in fade-in-0 zoom-in-95 duration-150 motion-reduce:animate-none absolute top-full left-0 right-0 z-20 mt-1 overflow-hidden rounded-btn border bg-white shadow-lg">
      <ul id={listId} role="listbox" aria-label={label} aria-busy={waiting} className="max-h-60 overflow-y-auto overscroll-contain">
        {hasOptions && items.map((item, index) => <li role="option" tabIndex={-1} id={`${listId}-${index}`} key={getKey(item)} aria-selected={value !== null && getKey(value) === getKey(item)}
          className={cn("cursor-pointer px-3 py-2 text-sm break-words pointer-coarse:min-h-11", active === index && "bg-[hsl(var(--muted))] outline-2 -outline-offset-2 outline-[hsl(var(--primary))]")}
          onPointerMove={() => setActive(index)} onPointerDown={event => event.preventDefault()} onClick={() => select(item)}>{renderOption ? renderOption(item) : getLabel(item)}</li>)}
      </ul>
      <div className="border-t p-3 space-y-2 text-sm text-gray-600">
        <p id={hintId} role="status" aria-live="polite">{waiting ? "Cargando…" : `${items.length.toLocaleString("es-GT")} de ${total.toLocaleString("es-GT")}`}</p>
        {!waiting && error && <div role="alert"><p>No se pudieron cargar las opciones.</p><button type="button" className="underline pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => { input.current?.focus(); setRetry(count => count + 1); }}>Reintentar</button></div>}
        {!waiting && !error && items.length === 0 && (emptyContent ?? <p>Sin resultados</p>)}
        {!waiting && !error && items.length < total && <button type="button" className="rounded-btn border px-3 py-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={() => { input.current?.focus(); setPage(previous => previous + 1); }}>Cargar más</button>}
      </div>
    </div>}
  </div>;
}
