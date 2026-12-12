import { afterEach, expect, it, vi } from "vitest";
import { api, ApiError } from "./api";
import { dispositionFilename, downloadFile, exportFilename, filenameSlug } from "./download";
import { fileTimestamp, setDisplayTimeZone } from "./formatters";
import { useAuthStore } from "@/stores/authStore";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); useAuthStore.setState({ tokens: null }); });
it.each([
  ["attachment; filename=plain.csv", "plain.csv"],
  ['attachment; filename="plain.csv"; filename*=UTF-8\'\'caf%C3%A9.csv', "café.csv"],
  ["attachment; filename*=UTF-8'es'caf%C3%A9.xlsx", "café.xlsx"],
  ['attachment; filename*=UTF-8\'\'%ZZ; filename="fallback.csv"', "fallback.csv"],
  ['attachment; filename="../../file.csv"', ".._.._file.csv"],
  [null, null], ["attachment", null],
])("parses Content-Disposition %s", (header, expected) => expect(dispositionFilename(header)).toBe(expected));
it("formats ASCII filenames in the platform time zone including local midnight", () => {
  setDisplayTimeZone("America/Guatemala");
  expect(fileTimestamp(new Date("2026-12-13T06:00:00Z"))).toBe("2026-12-13_000000");
  expect(exportFilename("kardex", "Café / Ñ-1", "xlsx", new Date("2026-12-13T05:30:45Z"))).toBe("stocklisto_kardex_Cafe-N-1_2026-12-12_233045.xlsx");
  expect(filenameSlug("A💊B")).toBe("A-B");
  expect(filenameSlug("á".repeat(50))).toHaveLength(40);
});
it.each([true, false])("saves the blob with a server filename or timestamp fallback (%s)", async server => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-13T05:30:45Z"));
  setDisplayTimeZone("America/Guatemala");
  const create = vi.fn(() => "blob:download"), revoke = vi.fn();
  vi.stubGlobal("URL", class extends URL { static createObjectURL = create; static revokeObjectURL = revoke; });
  const names: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("file", { headers: server ? { "Content-Disposition": "attachment; filename*=UTF-8''servidor.csv" } : {} })));
  try {
    await downloadFile("/reports/stock/export", { resource: "reporte-stock", ext: "csv" });
    expect(names).toEqual([server ? "servidor.csv" : "stocklisto_reporte-stock_2026-12-12_233045.csv"]);
    expect(document.querySelector('a[download]')).toBeNull();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith("blob:download");
  } finally { vi.useRealTimers(); }
});
it("refreshes through the single-flight JSON client and retries with the new bearer", async () => {
  useAuthStore.setState({ tokens: { accessToken: "old", refreshToken: "refresh" } });
  vi.spyOn(api, "get").mockImplementation(async () => { useAuthStore.setState({ tokens: { accessToken: "new", refreshToken: "new-refresh" } }); });
  const fetch = vi.fn().mockResolvedValueOnce(new Response("", { status: 401 })).mockResolvedValueOnce(new Response('{"detail":"Sin permiso"}', { status: 403 }));
  vi.stubGlobal("fetch", fetch);
  await expect(downloadFile("/export", { resource: "solicitudes", ext: "csv" })).rejects.toBeInstanceOf(ApiError);
  expect(api.get).toHaveBeenCalledWith("/auth/me");
  expect(fetch.mock.calls.map(call => call[1].headers.Authorization)).toEqual(["Bearer old", "Bearer new"]);
});
