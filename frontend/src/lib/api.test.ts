import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/authStore";
import { useCartStore } from "@/stores/cartStore";
import { useAlertStore } from "@/stores/alertStore";
import { queryClient } from "@/lib/queryClient";
import { ApiError, api } from "./api";

function jsonResponse(status: number, body: unknown, contentType = "application/json") {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: "",
    headers: { get: (name: string) => (name === "content-type" ? contentType : null) },
    json: async () => body,
  } as Response;
}

describe("api", () => {
  beforeEach(() => {
    useAuthStore.setState({
      user: { id: "1", nombre: "Ada", email: "ada@stocklisto.dev", rol: "ADMIN" },
      tokens: { accessToken: "access-1", refreshToken: "refresh-1" },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("parses an RFC 7807 problem into an ApiError carrying problem.type", async () => {
    const problem = {
      type: "out_of_stock",
      title: "Stock insuficiente",
      status: 409,
      detail: "No hay suficiente stock del lote.",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse(409, problem, "application/problem+json")),
    );

    await expect(api.get("/products/1")).rejects.toMatchObject({
      name: "ApiError",
      problem: { type: "out_of_stock", detail: "No hay suficiente stock del lote." },
    });

    try {
      await api.get("/products/1");
      throw new Error("expected api.get to reject");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).problem.type).toBe("out_of_stock");
    }
  });

  it("retries exactly once after a 401 by refreshing tokens, then replays the request", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(401, { type: "unauthorized" }))
      .mockResolvedValueOnce(
        jsonResponse(200, { accessToken: "access-2", refreshToken: "refresh-2" }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { data: "ok" }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await api.get<{ data: string }>("/products");

    expect(result).toEqual({ data: "ok" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/products");
    expect(fetchMock.mock.calls[1][0]).toBe("/api/v1/auth/refresh");
    expect(fetchMock.mock.calls[2][0]).toBe("/api/v1/products");
    expect(useAuthStore.getState().tokens?.accessToken).toBe("access-2");
  });

  it("logs out and does not retry when refresh itself fails", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(401, { type: "unauthorized" }))
      .mockResolvedValueOnce(jsonResponse(401, { type: "invalid_credentials" }))
      .mockResolvedValue(jsonResponse(204, null));
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.get("/products")).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(useAuthStore.getState().tokens).toBeNull();
  });
  it("shares one refresh among three concurrent 401s", async () => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/auth/refresh")) {
        await Promise.resolve();
        return jsonResponse(200, { accessToken: "access-2", refreshToken: "refresh-2" });
      }
      return (init.headers as Record<string, string>).Authorization === "Bearer access-1"
        ? jsonResponse(401, { type: "unauthorized" })
        : jsonResponse(200, { data: "ok" });
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(Promise.all([api.get("/a"), api.get("/b"), api.get("/c")]))
      .resolves.toEqual([{ data: "ok" }, { data: "ok" }, { data: "ok" }]);
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/auth/refresh"))).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(7);
  });

  it("logs out once after concurrent refresh failure and clears session data", async () => {
    useCartStore.getState().setCartId("previous-cart");
    useAlertStore.getState().setUnreadCount(5);
    queryClient.setQueryData(["private"], "previous-user");
    const logout = vi.spyOn(useAuthStore.getState(), "logout");
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/auth/logout")) return jsonResponse(204, null);
      return jsonResponse(401, { type: "unauthorized" });
    });
    vi.stubGlobal("fetch", fetchMock);
    const results = await Promise.allSettled([api.get("/a"), api.get("/b"), api.get("/c")]);
    expect(results.every((result) => result.status === "rejected")).toBe(true);
    expect(logout).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/auth/refresh"))).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/auth/logout"))).toHaveLength(1);
    expect(useAuthStore.getState().tokens).toBeNull();
    expect(useCartStore.getState().cartId).toBeNull();
    expect(useCartStore.getState().items).toEqual([]);
    expect(useAlertStore.getState().unreadCount).toBe(0);
    expect(queryClient.getQueryData(["private"])).toBeUndefined();
    expect(JSON.parse(sessionStorage.getItem("stocklisto-cart")!).state.cartId).toBeNull();
  });

  it("does not refresh again when the replay also returns 401", async () => {
    const fetchMock = vi.fn(async (url: string) => url.endsWith("/auth/refresh")
      ? jsonResponse(200, { accessToken: "access-2", refreshToken: "refresh-2" })
      : jsonResponse(401, { type: "unauthorized" }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.get("/products")).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

});
