import { downloadFile } from "@/lib/download";

export async function downloadSolicitudesCsv(filters: URLSearchParams, format: "csv" | "xlsx" = "csv"): Promise<void> {
  const params = new URLSearchParams(filters);
  params.delete("page");
  params.delete("limit");
  params.set("format", format);
  await downloadFile(`/solicitudes/export?${params}`, { resource: "solicitudes", ext: format });
}
