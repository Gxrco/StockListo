import { keepPreviousData, useInfiniteQuery, type QueryKey } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { toast } from "@/components/ui/Toast";

export interface CursorPage<D> {
  data: D;
  meta: { nextCursor: string | null; total: number; unreadCount?: number; withinDays?: number };
}

/** Accumulated server rows; filters in the key start a fresh cursor chain. */
export function useCursorList<T, D = T[]>(key: QueryKey, url: string, rowsFromData: (data: D) => T[], enabled = true, refetchInterval?: number, keepPrevious = false) {
  const query = useInfiniteQuery({
    queryKey: key,
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const [path, search] = url.split("?");
      const params = new URLSearchParams(search);
      params.set("limit", "50");
      if (pageParam) params.set("cursor", pageParam);
      return api.get<CursorPage<D>>(`${path}?${params}`);
    },
    getNextPageParam: page => page.meta?.nextCursor ?? undefined,
    enabled,
    refetchInterval,
    placeholderData: keepPrevious ? keepPreviousData : undefined,
  });
  const rows = query.data?.pages.flatMap(page => rowsFromData(page.data)) ?? [];
  const first = query.data?.pages[0];
  return {
    ...query, rows, first,
    tableProps: {
      rows,
      loading: enabled && query.isPending,
      error: query.isFetchNextPageError ? null : query.error,
      onRetry: () => { void query.refetch(); },
      hasMore: query.hasNextPage,
      loadingMore: query.isFetchingNextPage,
      total: first?.meta?.total,
      onLoadMore: () => {
        void query.fetchNextPage().then(result => {
          if (result.isError) toast.error(result.error instanceof ApiError ? result.error.problem.detail : "No se pudieron cargar más registros. Intenta de nuevo.");
        });
      },
    },
  };
}
