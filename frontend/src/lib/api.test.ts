import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/authStore";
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
      .mockResolvedValueOnce(jsonResponse(401, { type: "invalid_credentials" }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.get("/products")).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(useAuthStore.getState().tokens).toBeNull();
  });
});
