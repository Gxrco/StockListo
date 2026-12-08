import { api, ApiError } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";

export async function downloadSolicitudesCsv(filters: URLSearchParams, format: "csv" | "xlsx" = "csv"): Promise<void> {
  const params = new URLSearchParams(filters);
  params.delete("page");
  params.delete("limit");
  params.set("format", format);
  const request = () => {
    const token = useAuthStore.getState().tokens?.accessToken;
    return fetch(`/api/v1/solicitudes/export?${params}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  };
  const originalToken = useAuthStore.getState().tokens?.accessToken;
  let response = await request();
  if (response.status === 401 && originalToken) {
    if (useAuthStore.getState().tokens?.accessToken === originalToken) await api.get("/auth/me");
    response = await request();
  }
  if (!response.ok) {
    const problem: { type?: string; detail?: unknown } | null = await response.json().catch(() => null);
    throw new ApiError({ type: problem?.type ?? "http_error", title: "Error", status: response.status,
      detail: typeof problem?.detail === "string" ? problem.detail : "No se pudo exportar el reporte." });
  }
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `solicitudes.${format}`;
  document.body.appendChild(anchor);
  try { anchor.click(); } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
