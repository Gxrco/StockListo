import { api, ApiError } from "./api";
import { fileTimestamp } from "./formatters";
import { useAuthStore } from "@/stores/authStore";

export function filenameSlug(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 40).replace(/-$/, "");
}

export function exportFilename(resource: string, identifier?: string, ext?: string, date?: Date): string {
  const slug = identifier ? filenameSlug(identifier) : "";
  return `stocklisto_${filenameSlug(resource)}${slug ? `_${slug}` : ""}_${fileTimestamp(date)}${ext ? `.${ext}` : ""}`;
}

export function dispositionFilename(disposition: string | null): string | null {
  if (!disposition) return null;
  const extended = /(?:^|;)\s*filename\*\s*=\s*UTF-8'[^']*'([^;]+)/i.exec(disposition);
  let name: string | undefined;
  if (extended) {
    try { name = decodeURIComponent(extended[1].trim()); } catch { /* Try the plain filename. */ }
  }
  name ||= /(?:^|;)\s*filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(disposition)?.slice(1).find(Boolean)?.trim();
  return name ? Array.from(name, character => character === "/" || character === "\\" || character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127 ? "_" : character).join("") : null;
}

export async function downloadFile(path: string, options: { resource: string; identifier?: string; ext: string }): Promise<void> {
  const request = () => {
    const token = useAuthStore.getState().tokens?.accessToken;
    return fetch(`/api/v1${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  };
  const originalToken = useAuthStore.getState().tokens?.accessToken;
  let response = await request();
  if (response.status === 401 && originalToken) {
    // Reuse the JSON client's single-flight refresh for concurrent downloads.
    if (useAuthStore.getState().tokens?.accessToken === originalToken) await api.get("/auth/me");
    response = await request();
  }
  if (!response.ok) {
    const problem: { type?: string; detail?: unknown } | null = await response.json().catch(() => null);
    throw new ApiError({ type: problem?.type ?? "http_error", title: "Error", status: response.status,
      detail: typeof problem?.detail === "string" ? problem.detail : "No se pudo descargar el archivo." });
  }
  const filename = dispositionFilename(response.headers.get("Content-Disposition")) ?? exportFilename(options.resource, options.identifier, options.ext);
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  try { anchor.click(); } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
