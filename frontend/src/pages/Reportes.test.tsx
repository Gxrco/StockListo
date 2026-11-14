import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";
import Reportes from "./Reportes";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it("downloads CSV and XLSX with bearer auth and the server filename, retrying a 401", async () => {
    useAuthStore.setState({ tokens: { accessToken: "old", refreshToken: "refresh" } });
    vi.spyOn(api, "get").mockImplementation(async path => {
        if (path === "/auth/me") useAuthStore.setState({ tokens: { accessToken: "new", refreshToken: "refresh" } });
        return { data: [] };
    });
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("", { status: 401 })).mockImplementation(async () => new Response("all rows", { headers: { "Content-Disposition": 'attachment; filename="servidor.csv"' } }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("URL", class extends URL {
        static createObjectURL = vi.fn(() => "blob:report");
        static revokeObjectURL = vi.fn();
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { expect(this.download).toBe("servidor.csv"); });
    render(<QueryClientProvider client={new QueryClient()}><Reportes/></QueryClientProvider>);
    fireEvent.click(screen.getByText("Exportar CSV"));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/v1/reports/stock/export?format=csv", { headers: { Authorization: "Bearer new" } });
    fireEvent.click(screen.getByText("Exportar XLSX"));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenLastCalledWith("/api/v1/reports/stock/export?format=xlsx", { headers: { Authorization: "Bearer new" } });
});
