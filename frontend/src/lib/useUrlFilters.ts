import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";

/** List filters kept in the URL, so links, reloads and "back" restore the same list. */
export function useUrlFilters() {
  const [params, setParams] = useSearchParams();
  /** Null or empty removes the key. */
  const update = useCallback((patch: Record<string, string | null>) => setParams(current => {
    const next = new URLSearchParams(current);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value); else next.delete(key);
    }
    return next;
  }, { replace: true, preventScrollReset: true }), [setParams]);
  const page = Math.max(1, Math.floor(Number(params.get("pagina"))) || 1);
  return { get: (key: string) => params.get(key) ?? "", page, update };
}
